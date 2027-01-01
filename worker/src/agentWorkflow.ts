/**
 * The durable run of a server task. See ./agentTasks for how one is started.
 *
 * Each piece of the orchestration (../../services/runtime/orchestrate) is a
 * Workflow step. Cloudflare records a step's result once it returns; if the
 * worker restarts, run() is replayed and finished steps return their recorded
 * results instead of running again — so a task resumes at the wave it was on,
 * and the bots do not repeat work already posted.
 *
 * Kept in its own module because `cloudflare:workers` exists only inside the
 * Workers runtime, and ./index is also imported by the Node test suite.
 */

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { startRun, iterate, finishRun, type RunState } from '../../services/runtime/orchestrate';
import { openRuntime, postTaskBrief, firestoreConfig, sealingSecret, type TaskParams } from './agentTasks';
import { runBotReply, type ReplyParams, type ReplySecrets } from './botReplies';
import { TokenSource } from './firestoreRest';
import { open } from './taskCrypto';
import worker, { type Env } from './index';
import { inLanguage } from './messages';

/** Upper bound on waves, far above what MAX_ORCHESTRATED_STEPS allows. */
const MAX_WAVES = 40;

// Results are plain JSON; the cast only quiets the Serializable constraint.
const plain = <T>(value: T): any => JSON.parse(JSON.stringify(value));

export class AgentTaskWorkflow extends WorkflowEntrypoint<Env, TaskParams> {
    async run(event: Readonly<WorkflowEvent<TaskParams>>, step: WorkflowStep): Promise<unknown> {
        return inLanguage(event.payload.settings.language, () => this.work(event.payload, step));
    }

    private async work(params: TaskParams, step: WorkflowStep): Promise<unknown> {
        // Named again: a step may run outside the language of the run.
        const rt = await openRuntime(this.env, params, request => inLanguage(params.settings.language, () => worker.fetch(request, this.env)));

        const bookkeeping = { retries: { limit: 1, delay: '15 seconds' as const }, timeout: '15 minutes' as const };

        // Check at durable boundaries. An owner clearing the channel needs a
        // terminal status without a final report written into the locked scope.
        const stopForCleanup = (label: string) => step.do(label, async () => {
            if (!await rt.deleting()) return false;
            await rt.setTask({ status: 'stopped', phase: 'done' });
            return true;
        });

        try {
            if (await stopForCleanup('cleanup-before-start')) return { stopped: true };
            await step.do('start', async () => {
                await rt.setTask({ status: 'running', phase: 'planning' });
                return true;
            });

            if (params.brief) await step.do('brief', bookkeeping, async () => {
                await postTaskBrief(rt.rest, params);
                return true;
            });

            let state: RunState = await step.do('plan', bookkeeping, async () => plain(await startRun(rt.ctx)));

            for (let wave = 0; !state.finished && wave < MAX_WAVES; wave++) {
                const cancelled = await step.do(`cancel-check-${wave}`, async () => rt.cancelRequested());
                if (cancelled) {
                    state = { ...state, stopped: true, finished: true };
                    break;
                }

                if (state.sleepSeconds) {
                    // A durable pause: the instance sleeps without holding a
                    // request open, and wakes up here even after a restart.
                    await rt.setTask({ phase: 'waiting', waitUntil: Date.now() + state.sleepSeconds * 1000 });
                    await step.sleep(`pause-${wave}`, state.sleepSeconds * 1000);
                    state = { ...state, sleepSeconds: 0 };
                }

                if (await stopForCleanup(`cleanup-before-wave-${wave}`)) return { stopped: true };
                const current = state;
                // Not retried: a wave posts messages, and a retry would post
                // them twice. A bot's own failure is already posted as a reply.
                state = await step.do(`wave-${wave}`, { retries: { limit: 0, delay: 0 }, timeout: '30 minutes' }, async () => {
                    // Progress writes are awaited before the step ends: a
                    // promise still pending when it returns is reported by the
                    // runtime as hung code.
                    const writes: Promise<void>[] = [];
                    const next = await iterate(rt.ctx, current, progress => {
                        writes.push(rt.setTask({
                            phase: progress.phase,
                            step: progress.step,
                            totalSteps: progress.totalSteps,
                            bot: progress.bot || '',
                            progress: progress.progress
                        }));
                    });
                    await Promise.allSettled(writes);
                    return plain(next);
                });
            }

            if (await stopForCleanup('cleanup-before-report')) return { stopped: true };
            const final = state;
            await step.do('finishing', async () => {
                await rt.setTask({ phase: 'finishing', progress: final.evaluation?.progress ?? 0 });
                return true;
            });
            const report = await step.do('report', bookkeeping, async () => plain(await finishRun(rt.ctx, final)));

            await step.do('done', async () => {
                await rt.setTask({
                    status: final.stopped ? 'stopped' : 'done',
                    phase: 'done',
                    progress: report.progress,
                    result: String(report.answer).slice(0, 600)
                });
                return true;
            });
            return { progress: report.progress };
        } catch (error) {
            await rt.setTask({ status: 'failed', error: String((error as Error)?.message || error).slice(0, 500) });
            throw error;
        }
    }
}

/**
 * One server reply to a mention (./botReplies), run as a Workflow so it is
 * not tied to the request that asked for it. Its pieces are steps, each with
 * its own processor time, never retried: they post messages, and a retry
 * would post them twice.
 */
export class BotReplyWorkflow extends WorkflowEntrypoint<Env, ReplyParams> {
    async run(event: Readonly<WorkflowEvent<ReplyParams>>, step: WorkflowStep): Promise<unknown> {
        const params = event.payload;
        const secrets = await open<ReplySecrets>(params.sealed, sealingSecret(this.env));
        const tokens = new TokenSource(firestoreConfig(this.env), secrets.refreshToken || '');
        return plain(await runBotReply(this.env, params, secrets, tokens, request => worker.fetch(request, this.env),
            (name, work) => step.do(name, { retries: { limit: 0, delay: 0 }, timeout: '22 minutes' }, async () => { await work(); return true; })));
    }
}
