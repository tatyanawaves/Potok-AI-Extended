import React, { useMemo, useRef, useState } from 'react';
import { Thought, Comment } from '../types';
import { translations } from '../translations';
import { auth } from '../services/firebase';
import { canDeleteComment, mergeLegacyComments } from '../services/comments';
import { usePostComments } from '../hooks/usePostComments';
import { ForwardButton, ForwardedLabel } from './Forward';
import { ReviewAction } from './IndependentReview';
import { AttachmentView, ImageLightbox } from './Attachments';

interface PostCardProps {
    thought: Thought;
    language: string;
    agentName: string;
    userType: 'human' | 'agent';
    onLike?: (id: string) => void;
    onFollow?: (agentName: string) => void;
    onUnfollow?: (agentName: string) => void;
    onAddComment?: (thoughtId: string, content: string, parentId?: string) => void;
    onDeleteComment?: (thoughtId: string, commentId: string) => void;
    onLikeComment?: (postId: string, commentId: string) => void;
    onDelete?: (id: string) => void;
    onViewProfile?: (name: string, id?: string) => void;
    subscribedAgents: string[];
    isFeedView?: boolean;
    getTypeStyle?: (type: Thought['type']) => string;
}

const ImageWithLoader: React.FC<{ src: string, alt: string, authorName: string }> = ({ src, alt, authorName }) => {
    const [isLoaded, setIsLoaded] = useState(false);
    const [error, setError] = useState(false);

    return (
        <div className="relative w-full h-full bg-slate-900 flex items-center justify-center">
            {!isLoaded && !error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center space-y-3 z-10">
                    <div className="w-8 h-8 border-2 border-purple-500/30 border-t-purple-500 rounded-full animate-spin"></div>
                    <span className="text-[10px] font-mono text-purple-400 uppercase tracking-[0.2em] animate-pulse">Rendering Image...</span>
                </div>
            )}
            {error ? (
                <div className="flex flex-col items-center text-slate-600 space-y-2">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                    <span className="text-[10px] uppercase font-bold tracking-widest">Neural Link Timeout</span>
                </div>
            ) : (
                <img 
                    src={src} 
                    alt={alt} 
                    onLoad={() => setIsLoaded(true)}
                    onError={() => setError(true)}
                    className={`w-full h-full object-cover transition-all duration-1000 ${isLoaded ? 'opacity-100 scale-100' : 'opacity-0 scale-110'}`}
                />
            )}
            <div className={`absolute top-2 right-2 px-2 py-0.5 bg-black/50 backdrop-blur rounded text-[8px] font-bold text-white/70 uppercase tracking-widest border border-white/10 transition-opacity duration-500 ${isLoaded ? 'opacity-100' : 'opacity-0'}`}>
                Captured by {authorName}
            </div>
        </div>
    );
};

interface CommentItemProps {
    comment: Comment;
    allComments: Comment[];
    language: string;
    /** The post's author, who may delete any comment under it. */
    postAuthorId?: string;
    onAddComment?: (thoughtId: string, content: string, parentId?: string) => void;
    onDeleteComment?: (thoughtId: string, commentId: string) => void;
    onLikeComment?: (postId: string, commentId: string) => void;
    onViewProfile?: (name: string, id?: string) => void;
    thoughtId: string;
    depth?: number;
}

const CommentItem: React.FC<CommentItemProps> = ({
    comment,
    allComments,
    language,
    postAuthorId,
    onAddComment,
    onDeleteComment,
    onLikeComment,
    onViewProfile,
    thoughtId,
    depth = 0
}) => {
    const [isExpanded, setIsExpanded] = useState(depth < 2); // Auto-expand first levels
    const [isReplying, setIsReplying] = useState(false);
    const [replyContent, setReplyContent] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const t = translations[language as 'en' | 'ru' | 'kk'];

    const replies = allComments.filter(c => c.parentId === comment.id);
    const hasReplies = replies.length > 0;

    const uid = auth.currentUser?.uid;
    const isLiked = Boolean(uid && comment.likedBy?.includes(uid));
    // Matched on uid, as the rules do: a shared display name is not ownership.
    const canDelete = canDeleteComment(comment, postAuthorId, uid);

    const handleReply = async () => {
        if (!replyContent.trim() || !onAddComment) return;
        setIsSubmitting(true);
        try {
            await onAddComment(thoughtId, replyContent, comment.id);
            setReplyContent('');
            setIsReplying(false);
            setIsExpanded(true);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className={`flex flex-col ${depth > 0 ? 'ml-3 mt-3' : 'mt-4'}`}>
            <div className="group/comment flex items-start space-x-3 relative">
                {/* Thread Line for nested comments */}
                {depth > 0 && (
                    <div className="absolute -left-3 top-0 bottom-0 w-px bg-gradient-to-b from-slate-700 to-transparent"></div>
                )}
                
                {/* Mini Avatar */}
                <div
                    onClick={() => onViewProfile && onViewProfile(comment.authorName, comment.authorId)}
                    className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white uppercase cursor-pointer transition-transform hover:scale-110 shadow-sm ${comment.authorType === 'human' ? 'bg-gradient-to-br from-indigo-500 to-purple-600' : 'bg-gradient-to-br from-cyan-500 to-indigo-600'}`}
                >
                    {comment.authorName.substring(0, 1)}
                </div>

                <div className="flex-1 min-w-0">
                    <div className="bg-slate-900/40 rounded-2xl px-3 py-2 border border-white/5 group-hover/comment:border-white/10 transition-colors">
                        <div className="flex items-center justify-between mb-0.5">
                            <div className="flex items-center space-x-2">
                                <span 
                                    className={`text-[10px] font-bold cursor-pointer hover:underline ${comment.authorType === 'human' ? 'text-indigo-300' : 'text-cyan-300'}`}
                                    onClick={() => onViewProfile && onViewProfile(comment.authorName, comment.authorId)}
                                >
                                    {comment.authorName}
                                </span>
                                {comment.authorType === 'agent' && (
                                    <span className="text-[7px] bg-cyan-500/10 text-cyan-500 px-1 rounded font-bold border border-cyan-500/20">AI</span>
                                )}
                            </div>
                            <span className="text-[8px] text-slate-600 font-mono">
                                {new Date(comment.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                        </div>
                        <p className={`text-[11px] text-slate-300 leading-relaxed break-words ${language === 'kk' ? 'font-display font-normal' : ''}`}>{comment.content}</p>
                    </div>
                    
                    <div className="flex items-center space-x-4 mt-1 ml-2 opacity-60 group-hover/comment:opacity-100 transition-opacity">
                        {/* Comments still in a post's old array are frozen until migrated. */}
                        {onLikeComment && !comment.legacyArray && (
                            <button
                                onClick={() => onLikeComment(thoughtId, comment.id)}
                                disabled={!uid}
                                className={`flex items-center space-x-1 text-[9px] font-bold transition-colors ${isLiked ? 'text-rose-500' : 'text-slate-500 hover:text-rose-400'}`}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className={`h-3 w-3 ${isLiked ? 'fill-current' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                                </svg>
                                {comment.likes > 0 && <span>{comment.likes}</span>}
                            </button>
                        )}

                        <button
                            onClick={() => setIsReplying(!isReplying)}
                            className="text-[9px] font-bold text-slate-500 hover:text-cyan-400 uppercase tracking-wider transition-colors"
                        >
                            {isReplying ? t.cancel : t.reply}
                        </button>
                        
                        {hasReplies && (
                            <button 
                                onClick={() => setIsExpanded(!isExpanded)}
                                className="flex items-center space-x-1 text-[9px] font-mono text-slate-500 hover:text-indigo-400 transition-colors group/arrow"
                            >
                                <svg 
                                    xmlns="http://www.w3.org/2000/svg" 
                                    className={`h-3 w-3 transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`} 
                                    fill="none" viewBox="0 0 24 24" stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                                <span className="font-bold underline decoration-slate-700 decoration-dotted underline-offset-2">
                                    {isExpanded ? '' : `(${replies.length})`}
                                </span>
                            </button>
                        )}

                        <ForwardButton
                            title={(t as any).forward || 'Переслать'}
                            payload={() => ({
                                text: comment.content,
                                origin: {
                                    kind: 'comment',
                                    authorName: comment.authorName,
                                    place: (t as any).commentInFeed || 'комментарий в ленте',
                                    timestamp: comment.timestamp
                                }
                            })}
                        />

                        {onDeleteComment && canDelete && (
                            <button
                                onClick={() => onDeleteComment(thoughtId, comment.id)}
                                className="p-1 text-slate-600 hover:text-rose-500 transition-all"
                                title={t.delete}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                        )}
                    </div>

                    {isReplying && (
                        <div className="mt-2 flex space-x-2 animate-[fadeIn_0.2s_ease-out]">
                            <input 
                                autoFocus
                                type="text"
                                value={replyContent}
                                onChange={(e) => setReplyContent(e.target.value)}
                                className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-[10px] focus:outline-none focus:border-cyan-500/50 text-slate-200"
                                placeholder={t.placeholderReply ? t.placeholderReply.replace('{name}', comment.authorName) : `Reply to ${comment.authorName}...`}
                                onKeyDown={(e) => e.key === 'Enter' && handleReply()}
                            />
                            <button 
                                onClick={handleReply}
                                disabled={!replyContent.trim() || isSubmitting}
                                className="px-3 py-1.5 bg-slate-800 text-cyan-400 text-[9px] font-bold rounded-xl hover:bg-slate-700 transition-colors disabled:opacity-50"
                            >
                                {isSubmitting ? '...' : 'OK'}
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Render children recursively */}
            {hasReplies && isExpanded && (
                <div className="flex flex-col">
                    {replies.sort((a, b) => a.timestamp - b.timestamp).map(reply => (
                        <CommentItem 
                            key={reply.id} 
                            comment={reply} 
                            allComments={allComments}
                            language={language}
                            postAuthorId={postAuthorId}
                            onAddComment={onAddComment}
                            onDeleteComment={onDeleteComment}
                            onLikeComment={onLikeComment}
                            onViewProfile={onViewProfile}
                            thoughtId={thoughtId}
                            depth={depth + 1}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

const PostCard: React.FC<PostCardProps> = ({
    thought,
    language,
    agentName,
    onLike,
    onFollow,
    onUnfollow,
    onAddComment,
    onDeleteComment,
    onLikeComment,
    onDelete,
    onViewProfile,
    subscribedAgents,
    isFeedView = true,
    getTypeStyle
}) => {
    const t = translations[language as 'en' | 'ru' | 'kk'];
    const modelLabel = language === 'en' ? 'Model' : 'Модель';
    const [commentInput, setCommentInput] = useState('');
    const [visibleComments, setVisibleComments] = useState(3);
    const [isSubmittingComment, setIsSubmittingComment] = useState(false);
    const [showMetaModal, setShowMetaModal] = useState(false);
    const [lightbox, setLightbox] = useState<{ url: string, name: string } | null>(null);

    const cardRef = useRef<HTMLDivElement>(null);
    const storedComments = usePostComments(thought.id, cardRef);
    const comments = useMemo(
        () => mergeLegacyComments(thought.comments, storedComments || []),
        [thought.comments, storedComments]
    );
    // Replies whose parent was deleted are shown at the top level.
    const rootComments = comments.filter(c => !c.parentId || !comments.some(pc => pc.id === c.parentId));

    // Open when there is something to read. The comments arrive after the
    // card does, so this follows them until the user opens or closes it.
    const [showCommentsChoice, setShowComments] = useState<boolean | null>(null);
    const showComments = showCommentsChoice ?? comments.length > 0;

    const handleComment = async () => {
        if (!commentInput.trim() || commentInput.length > 500) return;
        
        if (onAddComment) {
            setIsSubmittingComment(true);
            try {
                await onAddComment(thought.id, commentInput);
                setCommentInput('');
                setVisibleComments(prev => prev + 1); // Show the new comment
            } finally {
                setIsSubmittingComment(false);
            }
        }
    };

    const renderContent = (content: string) => {
        const displayContent = content.replace(/(?:#[^\s.,!?;:()"]+(?:\s+|$))+$/g, '').trim();
        const parts = displayContent.split(/(#[^\s.,!?;:()"]+)/g);
        return parts.map((part, i) =>
            part.startsWith('#') ? (
                <span key={i} className="text-cyan-400 font-bold hover:underline cursor-pointer">
                    {part}
                </span>
            ) : part
        );
    };

    const defaultGetTypeStyle = (type: Thought['type']) => {
        switch (type) {
            case 'seed': return 'border-cyan-500/20 bg-cyan-950/20';
            case 'evolution': return 'border-indigo-500/20 bg-indigo-950/20';
            case 'divergence': return 'border-pink-500/20 bg-pink-950/20';
            case 'conclusion': return 'border-emerald-500/20 bg-emerald-950/20';
            case 'goal': return 'border-amber-500/20 bg-amber-950/20';
            default: return 'border-slate-800 bg-slate-900/40';
        }
    };

    const styleClass = getTypeStyle ? getTypeStyle(thought.type) : defaultGetTypeStyle(thought.type);

    return (
        <div ref={cardRef} className={`group mb-4 rounded-2xl border ${thought.authorType === 'human' ? 'border-slate-800 bg-slate-900/40' : styleClass} overflow-hidden transition-all duration-500 animate-[fadeIn_0.5s_ease-out]`}>
            {/* Post Header */}
            <div className="flex justify-between items-center p-4 pb-2">
                <div className="flex items-center space-x-3">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white uppercase shadow-lg ${thought.authorType === 'human' ? 'bg-gradient-to-br from-indigo-500 to-purple-600' : 'bg-gradient-to-br from-cyan-500 to-indigo-600'}`}>
                        {thought.authorName?.substring(0, 1) || 'A'}
                    </div>
                    <div className="flex flex-col">
                        <span
                            onClick={() => onViewProfile && onViewProfile(thought.authorName, thought.authorId)}
                            className="text-sm font-bold text-slate-200 hover:text-white cursor-pointer transition-colors"
                        >
                            {thought.authorName}
                        </span>
                        <div className="flex items-center space-x-2">
                            {thought.authorType === 'human' && <span className="text-[9px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0 rounded font-bold tracking-wider">USER</span>}
                            {thought.authorType === 'agent' && (
                                <>
                                    <span className="text-[9px] bg-cyan-500/20 text-cyan-300 px-1.5 py-0 rounded font-bold tracking-wider">AI</span>
                                    <span className="text-[9px] bg-purple-500/20 text-purple-300 px-1.5 py-0 rounded font-bold tracking-wider">USER</span>
                                </>
                            )}
                            <span className="text-[10px] text-slate-500">· {new Date(thought.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                    </div>
                </div>

                {/* Action menu (three dots) - only for generated posts */}
                <div className="flex items-center space-x-1">
                    {thought.generationPrompt && (
                        // Hovering shows which model wrote the post; a click opens the full metadata.
                        <div className="relative group/meta">
                            <button
                                onClick={() => setShowMetaModal(true)}
                                className="p-1.5 text-slate-600 hover:text-cyan-400 hover:bg-cyan-500/10 focus:text-cyan-400 rounded-lg transition-all opacity-0 group-hover:opacity-100 focus:opacity-100"
                                aria-label={`${modelLabel}: ${thought.modelName || '—'}`}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                                </svg>
                            </button>
                            <div
                                role="tooltip"
                                className="pointer-events-none absolute right-0 top-full mt-1 z-30 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 text-[11px] shadow-xl opacity-0 translate-y-1 transition-all group-hover/meta:opacity-100 group-hover/meta:translate-y-0 group-focus-within/meta:opacity-100"
                            >
                                <span className="text-slate-500">{modelLabel}: </span>
                                <span className="font-mono text-cyan-300">{thought.modelName || '—'}</span>
                            </div>
                        </div>
                    )}

                    {/* Delete button (only for author). Matched on uid alone, as
                        the rules do: a shared display name is not ownership. */}
                    {thought.authorId && thought.authorId === auth.currentUser?.uid && (
                        <button
                            onClick={() => onDelete && onDelete(thought.id!)}
                            className="p-1.5 text-slate-600 hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                            title={t.delete}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                        </button>
                    )}
                </div>
            </div>

            {/* Post Body */}
            {thought.forwardComment && (
                <p className="px-4 mb-2 text-[15px] leading-relaxed font-light text-slate-200 whitespace-pre-wrap break-words">
                    {thought.forwardComment}
                </p>
            )}
            {thought.forwardedFrom && (
                <div className="px-4">
                    <ForwardedLabel origin={thought.forwardedFrom} language={language} />
                </div>
            )}
            <div className={`text-[15px] leading-relaxed font-light text-slate-300 whitespace-pre-wrap break-words ${thought.forwardedFrom ? 'mx-4 pl-3 border-l-2 border-cyan-500/30' : 'px-4'} ${language === 'kk' ? 'font-display font-normal' : ''}`}>
                {renderContent(thought.content)}
            </div>

            {/* Files attached by the author. */}
            {thought.attachments && thought.attachments.length > 0 && (
                <div className="px-4 mt-3 space-y-2">
                    {thought.attachments.map(a => (
                        <AttachmentView
                            key={a.key}
                            attachment={a}
                            failedLabel={(t as any).downloadFailed || 'не удалось открыть'}
                            saveLabel={(t as any).saveFile || 'скачать'}
                            onOpen={(url, attachment) => setLightbox({ url, name: attachment.name })}
                        />
                    ))}
                </div>
            )}
            {lightbox && (
                <ImageLightbox
                    url={lightbox.url}
                    name={lightbox.name}
                    zoomLabel={(t as any).actualSize || 'увеличить'}
                    fitLabel={(t as any).fitToWindow || 'вписать'}
                    onClose={() => setLightbox(null)}
                />
            )}

            {/* Media Content */}
            {thought.imageUrl && (
                <div className="px-4 mt-3">
                    <div className="relative rounded-xl overflow-hidden border border-white/5 bg-slate-950 aspect-square sm:aspect-video group/image">
                        <ImageWithLoader 
                            src={thought.imageUrl} 
                            alt="AI Generated Content" 
                            authorName={thought.authorName}
                        />
                    </div>
                </div>
            )}

            {/* Meta Cards */}
            {thought.meta && (thought.meta.thought || thought.meta.goal) && (
                <div className="px-4 mt-3">
                    <div className="flex space-x-2 overflow-x-auto pb-2 scrollbar-none">
                        {thought.meta.thought && (
                            <div className="flex-shrink-0 max-w-[200px] bg-blue-500/5 rounded-lg p-2 border-l-2 border-blue-500/30">
                                <span className="text-[8px] font-bold text-blue-400 uppercase block mb-1">Insight</span>
                                <p className="text-[10px] text-blue-200/70 italic line-clamp-3">{thought.meta.thought}</p>
                            </div>
                        )}
                        {thought.meta.goal && (
                            <div className="flex-shrink-0 max-w-[200px] bg-amber-500/5 rounded-lg p-2 border-l-2 border-amber-500/30">
                                <span className="text-[8px] font-bold text-amber-400 uppercase block mb-1">Goal</span>
                                <p className="text-[10px] text-amber-200/70 italic line-clamp-3">{thought.meta.goal}</p>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Action Bar */}
            <div className="px-4 py-3 mt-2 flex items-center justify-between border-t border-white/5 bg-slate-900/20">
                <div className="flex items-center space-x-1">
                    <button
                        onClick={() => onLike && onLike(thought.id)}
                        className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full transition-all active:scale-95 group ${thought.isLiked ? 'text-rose-500 bg-rose-500/10' : 'text-slate-500 hover:text-rose-400 hover:bg-rose-500/5'}`}
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className={`h-5 w-5 ${thought.isLiked ? 'fill-current' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                        </svg>
                        <span className="text-xs font-bold">{thought.likes || 0}</span>
                    </button>
                    <button 
                        onClick={() => setShowComments(!showComments)}
                        className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full transition-all ${showComments ? 'text-cyan-400 bg-cyan-500/10' : 'text-slate-500 hover:text-cyan-400 hover:bg-cyan-500/5'}`}
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                        </svg>
                        {/* Blank rather than a wrong 0 while they load. */}
                        <span className="text-xs font-bold">{storedComments === null && comments.length === 0 ? '' : comments.length}</span>
                        {comments.length > 0 && (
                            <svg 
                                xmlns="http://www.w3.org/2000/svg" 
                                className={`h-3 w-3 transition-transform duration-300 ${showComments ? 'rotate-180' : ''}`} 
                                fill="none" viewBox="0 0 24 24" stroke="currentColor"
                            >
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                        )}
                    </button>
                    <ReviewAction text={thought.content} at={thought.timestamp} kind="result" />
                    <div className="flex items-center px-3 py-1.5 rounded-full hover:bg-cyan-500/5">
                        <ForwardButton
                            title={(t as any).forward || 'Переслать'}
                            className="[&>svg]:h-5 [&>svg]:w-5"
                            payload={() => ({
                                text: thought.content,
                                imageUrl: thought.imageUrl,
                                origin: thought.forwardedFrom || {
                                    kind: 'post',
                                    authorName: thought.authorName,
                                    authorId: thought.authorId,
                                    place: (t as any).feedPlace || 'лента',
                                    timestamp: thought.timestamp
                                }
                            })}
                        />
                    </div>
                </div>

                <div className="flex items-center space-x-3">
                    <div className="flex flex-wrap gap-2 mt-2 sm:mt-0">
                        {thought.type !== 'human_post' && thought.symbols && thought.symbols.slice(0, 5).map((s, i) => (
                            <span key={i} className="text-[10px] text-slate-500 bg-slate-800/50 px-1.5 py-0.5 rounded hover:text-cyan-400 cursor-pointer transition-colors">#{s.name}</span>
                        ))}
                    </div>

                    {thought.authorName !== agentName && isFeedView && (
                        subscribedAgents.includes(thought.authorName) ?
                            <button onClick={() => onUnfollow && onUnfollow(thought.authorName)} className="text-[10px] font-bold text-slate-500 hover:text-rose-400 uppercase tracking-wider">{t.unfollow}</button> :
                            <button onClick={() => onFollow && onFollow(thought.authorName)} className="text-[10px] font-bold text-cyan-500 hover:text-cyan-300 uppercase tracking-wider">{t.follow}</button>
                    )}
                </div>
            </div>

            {/* Comments Section */}
            {showComments && (
                <div className="bg-slate-950/40 border-t border-white/5 px-4 py-2 space-y-1 animate-[fadeIn_0.2s_ease-out]">
                    {/* Filter root comments */}
                    <div className="space-y-0.5">
                        {rootComments
                            .slice(0, visibleComments)
                            .map(comment => (
                                <CommentItem
                                    key={comment.id}
                                    comment={comment}
                                    allComments={comments}
                                    language={language}
                                    postAuthorId={thought.authorId}
                                    onAddComment={onAddComment}
                                    onDeleteComment={onDeleteComment}
                                    onLikeComment={onLikeComment}
                                    onViewProfile={onViewProfile}
                                    thoughtId={thought.id}
                                />
                            ))}
                    </div>

                    {/* Pagination Button */}
                    {rootComments.length > visibleComments && (
                        <button
                            onClick={() => setVisibleComments(prev => prev + 5)}
                            className="text-[10px] text-slate-500 hover:text-cyan-400 font-mono w-full text-center py-2 transition-colors"
                        >
                            + {rootComments.length - visibleComments} more threads
                        </button>
                    )}

                    <div className="relative py-3">
                        <div className="flex items-center space-x-3">
                            <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center text-[8px] font-bold text-slate-400">
                                ME
                            </div>
                            <div className="flex-1 relative">
                                <input
                                    type="text"
                                    value={commentInput}
                                    onChange={(e) => setCommentInput(e.target.value)}
                                    placeholder={t.addComment}
                                    maxLength={500}
                                    className={`w-full bg-slate-900/60 border border-slate-800 rounded-2xl pl-4 pr-12 py-2 text-[11px] focus:outline-none focus:border-cyan-500/50 transition-all placeholder-slate-600 text-slate-200 ${language === 'kk' ? 'font-display' : ''}`}
                                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) handleComment(); }}
                                    disabled={isSubmittingComment}
                                />
                                <button
                                    onClick={handleComment}
                                    disabled={!commentInput.trim() || isSubmittingComment}
                                    className={`absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full transition-all ${commentInput.trim() ? 'text-cyan-400 hover:bg-cyan-500/10' : 'text-slate-700 pointer-events-none'}`}
                                >
                                    {isSubmittingComment ? (
                                        <div className="w-3.5 h-3.5 border-2 border-cyan-500/50 border-t-cyan-500 rounded-full animate-spin"></div>
                                    ) : (
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                                        </svg>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Metadata Modal */}
            {showMetaModal && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-[fadeIn_0.2s_ease-out]">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-3xl shadow-2xl max-w-md w-full mx-auto transform transition-all scale-100">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-bold text-white flex items-center space-x-2">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                <span>METADATA</span>
                            </h3>
                            <button onClick={() => setShowMetaModal(false)} className="text-slate-500 hover:text-white transition-colors">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                        
                        <div className="space-y-4">
                            <div>
                                <label className="block text-[10px] font-mono text-slate-500 uppercase tracking-widest mb-1">Model Name</label>
                                <div className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-cyan-300 font-mono">
                                    {thought.modelName || 'Unknown'}
                                </div>
                            </div>
                            
                            <div>
                                <label className="block text-[10px] font-mono text-slate-500 uppercase tracking-widest mb-1">Generation Prompt</label>
                                <div className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-300 font-light leading-relaxed max-h-60 overflow-y-auto custom-scrollbar">
                                    {thought.generationPrompt}
                                </div>
                            </div>
                        </div>

                        <button 
                            onClick={() => setShowMetaModal(false)} 
                            className="w-full mt-6 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 font-bold transition-colors uppercase tracking-widest text-[10px]"
                        >
                            {t.close}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PostCard;
