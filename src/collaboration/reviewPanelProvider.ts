import * as vscode from 'vscode';
import { VirtualFileSystem } from '../core/remoteFileSystemProvider';
import { SocketIOAPI } from '../api/socketio';
import { CommentThreadSchema, DocumentRangesSchema } from '../api/extendedBase';

const reviewOpenCommentDecorationOption: vscode.DecorationRenderOptions = {
    // backgroundColor: 'rgba(243, 177, 17, 0.3)',
    backgroundColor: new vscode.ThemeColor('editor.hoverHighlightBackground'),
    gutterIconPath: 'resources/gutter-comment-unresolved.svg',
};

const reviewResolvedCommentDecorationOption: vscode.DecorationRenderOptions = {
    gutterIconPath: 'resources/gutter-pass.svg',
};

const reviewInsertChangeDecorationOption: vscode.DecorationRenderOptions = {
    // color: 'rgba(44, 142, 48, 0.3)',
    backgroundColor: new vscode.ThemeColor('diffEditor.insertedTextBackground'),
    gutterIconPath: 'resources/gutter-edit.svg',
};

const reviewDeleteChangeDecorationOption: vscode.DecorationRenderOptions = {
    // color: 'rgba(197, 6, 11, 1.0)',
    fontStyle: 'text-decoration: line-through;',
    backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground'),
    gutterIconPath: 'resources/gutter-edit.svg',
};

function fixGutterIconAbsolutePaths(context: vscode.ExtensionContext) {
    for (const option of [
            reviewOpenCommentDecorationOption,
            reviewResolvedCommentDecorationOption, 
            reviewInsertChangeDecorationOption,
            reviewDeleteChangeDecorationOption
        ]) {
        if (option.gutterIconPath) {
            option.gutterIconPath = context.asAbsolutePath(option.gutterIconPath as string);
        }
    }
}

export class ReviewPanelProvider {
    private reviewRecords: {[docId:string]: DocumentRangesSchema} = {};
    private reviewThreads: {[threadId:string]: CommentThreadSchema} = {};

    constructor(
        private readonly vfs: VirtualFileSystem,
        readonly context: vscode.ExtensionContext,
        private readonly socket: SocketIOAPI,
    ) {
        fixGutterIconAbsolutePaths(context);
        // init review records
        this.vfs.getAllDocumentReviews().then((records) => {
            const {ranges,threads} = records!;
            this.reviewRecords = ranges;
            this.reviewThreads = threads;
            this.refreshReviewDecorations();
            this.registerEventHandlers();
        });
    }

    private registerEventHandlers() {
        this.socket.updateEventHandlers({
            onCommentThreadResolved: (threadId, userInfo) => {
                const thread = this.reviewThreads[threadId];
                if (thread) {
                    thread.resolved = true;
                    thread.resolved_by_user = userInfo;
                    thread.resolved_at = new Date().toISOString();
                    this.refreshReviewDecorations(thread.doc_id);
                }
            },
            onCommentThreadReopen: (threadId) => {
                const thread = this.reviewThreads[threadId];
                if (thread) {
                    thread.resolved = false;
                    thread.resolved_by_user = undefined;
                    thread.resolved_at = undefined;
                    this.refreshReviewDecorations(thread.doc_id);
                }
            },
            onCommentThreadDeleted: (threadId) => {
                const thread = this.reviewThreads[threadId];
                if (thread) {
                    delete this.reviewThreads[threadId];
                    this.refreshReviewDecorations(thread.doc_id);
                }
            },
            onCommentThreadMessageCreated: (threadId, message) => {
                const thread = this.reviewThreads[threadId];
                if (thread) {
                    // case 1: `otUpdateApplied` arrives first
                    thread.messages.push(message);
                    this.refreshReviewDecorations(thread.doc_id);
                } else {
                    // case 2: `new-comment` arrives first
                    this.reviewThreads[threadId] = {
                        // eslint-disable-next-line @typescript-eslint/naming-convention
                        doc_id: undefined, // fill in later
                        messages: [message],
                    };
                }
            },
            onCommentThreadMessageEdited: (threadId, messageId, message) => {
                const thread = this.reviewThreads[threadId];
                if (thread) {
                    const index = thread.messages.findIndex((m) => m.id === messageId);
                    if (index !== -1) {
                        thread.messages[index].content = message;
                        this.refreshReviewDecorations(thread.doc_id);
                    }
                }
            },
            //
            onFileChanged: (update) => {
                if (update.op===undefined) { return; }
                // update review records' comments
                if (update.op[0].t !== undefined && update.op[0].c !== undefined) {
                    const docId = update.doc;
                    const {p,c,t} = update.op[0];
                    const userId = update.meta?.user_id || '';
                    this.reviewRecords[docId].comments.push({
                        id: t,
                        op: {p,c,t},
                        metadata: {
                            // eslint-disable-next-line @typescript-eslint/naming-convention
                            user_id: userId, ts: new Date().toISOString(),
                        }
                    });
                    // update review threads with `doc_id`
                    const thread = this.reviewThreads[t];
                    if (thread) {
                        // case 2: `new-comment` arrives first
                        if (thread.doc_id === undefined) {
                            thread.doc_id = docId;
                            this.refreshReviewDecorations(docId);
                        }
                    } else {
                        // case 1: `otUpdateApplied` arrives first
                        this.reviewThreads[t] = {
                            // eslint-disable-next-line @typescript-eslint/naming-convention
                            doc_id: docId,
                            messages: [],
                        };
                    }
                }
                // update review records' changes
                if (update?.meta?.tc !== undefined) {
                    const docId = update.doc;
                    const userId = update.meta?.user_id || '';
                    const ranges = this.reviewRecords[docId];
                    if (ranges) {
                        for (const op of update.op) {
                            ranges.changes.push({
                                id: update.meta.tc,
                                op,
                                metadata: {
                                    // eslint-disable-next-line @typescript-eslint/naming-convention
                                    user_id: userId, ts: new Date().toISOString(),
                                }
                            });
                        }
                        // debounce refresh review decorations
                        setTimeout(() => {
                            this.refreshReviewDecorations(docId);
                        }, 100);
                    }
                }
            },
        });
    }

    private refreshReviewDecorations(docId?: string) {

    }

    get triggers() {
        return [];
    }
}
