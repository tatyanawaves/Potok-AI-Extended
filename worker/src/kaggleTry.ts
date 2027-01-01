import type { Trial } from '../../services/kaggleCheck';

/**
 * A trial of a bot's Kaggle script before the person is asked about it, in a
 * throwaway sandbox on their own E2B key.
 *
 * Nobody has said yes to this code yet, so the sandbox has no internet: code
 * could carry the board's texts out. The data files people named in the task
 * are fetched by the service and handed to the script when it opens their
 * addresses. Anything the sandbox cannot give (another address, a missing
 * library) ends the trial without a verdict: it is no fault of the code.
 */

/** The script gets this long; the person is waiting for the reply. */
export const TRIAL_SECONDS = 100;
/** What is sent into the sandbox with the script. */
const MAX_DATA = 4_000_000;
const MARK = '@@TRIAL@@';

/** Runs inside the child process, around the script. */
const SHIM = `
import io, json, os, runpy, socket, sys, traceback, urllib.request, urllib.response
from email.message import Message
DATA = json.load(open("data.json", encoding="utf-8"))
def away(what):
    sys.stderr.write("trial: no access to %s\\n" % (what,)); sys.stderr.flush(); os._exit(97)
def body(url):
    return DATA[url].encode("utf-8") if url in DATA else away(url)
def opened(self, target, data=None, timeout=None):
    url = target if isinstance(target, str) else target.full_url
    if url.startswith(("file:", "data:")): return real_open(self, target, data)
    head = Message(); raw = body(url); head["Content-Type"] = "text/plain; charset=utf-8"; head["Content-Length"] = str(len(raw))
    answer = urllib.response.addinfourl(io.BytesIO(raw), head, url, 200); answer.msg = "OK"
    return answer
real_open = urllib.request.OpenerDirector.open
urllib.request.OpenerDirector.open = opened
try:
    import requests
    def asked(self, method, url, **more):
        answer = requests.Response(); answer.status_code = 200; answer.url = url; answer.encoding = "utf-8"; answer.reason = "OK"
        raw = body(url); answer.raw = io.BytesIO(raw); answer._content = raw
        return answer
    requests.Session.request = asked
except ImportError: pass
socket.getaddrinfo = lambda host, *a, **k: away(host)
sys.argv = ["script.py"]
sys.path.insert(0, os.getcwd())
runpy.run_path("script.py", run_name="__main__")
`;

/** Runs in the sandbox: puts the files down, starts the script apart, and reports. */
export const trialProgram = (code: string, data: Record<string, string>, seconds = TRIAL_SECONDS, out = '/kaggle/working'): string => {
    const bytes = new TextEncoder().encode(JSON.stringify({ code, data, shim: SHIM, out, seconds }));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `import base64, json, os, subprocess, sys, tempfile
def trial(p):
    out, place = p["out"], tempfile.mkdtemp()
    try: os.makedirs(out, exist_ok=True)
    except OSError: subprocess.run("sudo -n mkdir -p '%s' && sudo -n chmod 777 '%s'" % (out, out), shell=True, capture_output=True)
    if not os.access(out, os.W_OK): return {"state": "unavailable", "error": "no place for the files"}
    for name, text in (("script.py", p["code"]), ("shim.py", p["shim"]), ("data.json", json.dumps(p["data"]))):
        with open(os.path.join(place, name), "w", encoding="utf-8") as f: f.write(text)
    said, failed = os.path.join(place, "out.txt"), os.path.join(place, "err.txt")
    state, code = "passed", 0
    with open(said, "wb") as o, open(failed, "wb") as e:
        try: code = subprocess.run([sys.executable, "-X", "utf8", "shim.py"], cwd=place, stdout=o, stderr=e, stdin=subprocess.DEVNULL, timeout=p["seconds"], env={**os.environ, "MPLBACKEND": "Agg"}).returncode
        except subprocess.TimeoutExpired: state = "unfinished"
    with open(failed, "rb") as f: error = f.read()[-20000:].decode("utf-8", "replace").strip()
    last = error.splitlines()[-1] if error else ""
    if state == "passed" and code:
        state = "unavailable" if code == 97 or code < 0 or last.startswith(("ModuleNotFoundError", "ImportError", "MemoryError")) else "failed"
    at = error.find('File "script.py"') if 'File "script.py"' in error else error.find("script.py")
    files = [os.path.relpath(os.path.join(d, n), out).replace(os.sep, "/") for d, _, names in os.walk(out) for n in names if os.path.getsize(os.path.join(d, n))]
    return {"state": state, "error": (error[max(0, error.rfind("\\n", 0, at)):] if at >= 0 else error)[-1500:].strip() if state != "passed" else "", "files": sorted(files)[:50]}
print("${MARK}" + json.dumps(trial(json.loads(base64.b64decode("${btoa(binary)}")))))
`;
};

/** The report among whatever else the sandbox printed. */
export const readTrial = (printed: string): Trial => {
    const at = printed.lastIndexOf(MARK);
    try {
        if (at >= 0) return JSON.parse(printed.slice(at + MARK.length).split('\n')[0]);
    } catch { /* cut short */ }
    return { state: 'unavailable', error: `no report: ${printed.slice(-200)}` };
};

/** Only whole files: half of one would make good code look wrong. */
export const dataFor = async (urls: string[], read: (url: string) => Promise<string | null>): Promise<Record<string, string>> => {
    const data: Record<string, string> = {};
    let size = 0;
    for (const [i, text] of (await Promise.all(urls.map(url => read(url).catch(() => null)))).entries()) {
        if (text === null || size + text.length > MAX_DATA) continue;
        size += text.length;
        data[urls[i]] = text;
    }
    return data;
};
