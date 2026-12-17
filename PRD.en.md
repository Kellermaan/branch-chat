# Branch Chat Product Requirements Document

[简体中文](./PRD.md) | English

| Item | Content |
|---|---|
| Product form | Cloud-deployable multi-account web application |
| Document version | v0.6.0 |
| Updated | 2026-12-16 |
| Status | Pending product review |
| Data ownership | Each account owns an isolated personal workspace; data is stored in the cloud and synchronized across devices |
| Scope of this document | Defines product goals, experience, rules, and acceptance criteria only; does not lock engineering implementation |

---

## 0. Key Decisions in This Version

This version first resolves product rules that were conflicting or unclear in earlier versions:

| Topic | v0.6 Decision |
|---|---|
| Root node | A thread may have one or more root nodes; root nodes are created directly by user questions, and no invisible placeholder root is created |
| Node management control | Users decide how nodes branch, merge, are ordered, and are deleted. The system imposes no upper limit on the number of sources, does not automatically remove user-selected nodes, and does not decide which paths to keep; it only validates semantics, data validity, and technical boundaries |
| Model sources | Users can freely choose among three types of available models: system-provided, admin-granted per user, and user-owned; admins can configure models and set their availability scope in the admin console |
| Per-node model | Each normal question or merge independently selects a model; the node records the model actually used, and switching models does not modify completed nodes |
| Merge context semantics | A merge must preserve the structure of "common context + each source branch" and must not masquerade as a naturally occurring linear conversation |
| Merge source order | Defaults to selection order; users can move sources up or down in the merge panel; preview order is the final order |
| Completed nodes | Question and answer content is not editable and cannot be regenerated in place; only the title may be changed. To ask a different question, branch again from the parent node |
| Generation states | Nodes that are generating, stopped, failed, or interrupted cannot be used as parents or merge sources; only completed nodes can continue, merge, and export |
| Failure recovery | Stopped, failed, or interrupted generations retain partial content; retries overwrite the answer within the original node instead of creating a new node, and clearly warn that the model will be called again |
| Duplicate merges | Detected by "ordered source set + question after trimming leading and trailing whitespace"; when an identical merge exists, offer "Open existing node" and "Create new anyway" side by side and let the user decide |
| Context window | 70% is a yellow warning, 90% is a red warning, and exceeding the available input budget blocks submission; the fixed 70% hard block is no longer used |
| Accounts and cloud sync | Support email registration, login, password recovery, and logout; data is isolated by account and stored in the cloud, and can be resumed after signing in on another device |
| Privacy boundary | Conversations are stored in the deployer's cloud; during generation, the selected context is sent to the model service selected for that node. The UI must clearly show the model source, provider call boundary, and cloud storage boundary |
| Model credentials | Keys for system models, admin-granted models, and user-owned models are encrypted and stored server-side; keys are never echoed and do not enter export files, backups, normal runtime logs, or admin views of user keys |
| Account data import | Validate the entire file first, then replace the current account's data after user confirmation; no implicit merging is provided, and model keys and admin grant relationships are neither imported nor exported with the file |
| Generation jobs | Executed server-side after submission; closing the page or switching devices does not cancel generation, and status and results remain viewable after reopening |
| Outline view | Always accessible from the top; when a thread reaches 50 nodes, proactively prompt the user to use it without forcing a switch; nodes can expand or collapse their child nodes |

---

## 1. Product Summary

**One-sentence definition**: Branch Chat is a cloud AI conversation canvas for deep exploration. After signing in, users can branch from any completed node; once exploration is done, they can explicitly merge multiple completed exploration paths into a new node to continue asking questions, access across devices, or export and retain the results.

**Core value**:

1. **Exploration does not contaminate other paths**: After branching from a node, the new path inherits only that node's ancestors and does not carry content from sibling branches.
2. **Merging has an explicit basis**: During a merge, users can see the common context, what each source branch contributes, and the order in which the model will read them.
3. **The process is understandable and portable**: The canvas makes relationships clear, the outline enables quick navigation, and Markdown and JSON let users take results elsewhere.
4. **Account isolation and cloud access**: Each account has an isolated workspace, data is saved in the cloud and synchronized across devices, and users can export or delete all their data at any time.
5. **Free model choice**: System-provided, admin-granted, and user-owned models all appear in one available-model list; each node can independently choose a model.

**North-star experience**: Users can confidently explore multiple paths and, when needed, merge them accurately without having to guess what the model actually saw.

---

## 2. Background and Problem

### 2.1 Problems with Existing Conversations

Linear chat is suitable for short Q&A but not for continuous learning and complex reasoning:

1. **A false premise cannot be truly withdrawn**: A misunderstanding or detour remains in the prefix of every subsequent request, continuously contaminating the model.
2. **Exploration is forced into a binary choice**: When comparing two explanations, implementation approaches, or learning paths, users have to mix the topics into one context.
3. **Longer context becomes less transparent**: Users have difficulty knowing what will be sent, what is outdated, and how much room remains in the model window.
4. **Conclusions cannot converge naturally**: Even after two paths are fully explored, there is no explicit action that lets the model see both paths and answer a cross-branch question.
5. **Results are easily scattered**: A conversation process is usually not a directly reusable knowledge document, and later cleanup is costly.

### 2.2 Opportunity

Conversations naturally form a graph instead of always being a single line moving forward:

- Branching lets different hypotheses, questions, and explanations develop independently.
- Merging lets mature branches reason together about the same question.
- Visualization lets users see context boundaries instead of hiding them inside prompts.
- Export turns an exploration into material that can be saved, searched, and given to a model again.

### 2.3 Product Principles

1. **Context boundaries are hard boundaries**: Sibling branches never enter a request merely because they are in the same thread.
2. **Merging must faithfully express sources**: The model must neither assume that parallel exploration happened in causal order nor lose the relationships between merge sources.
3. **Completed conversations are stable records**: Once a node is completed, its question and answer become facts that subsequent branches depend on and are not modified in place.
4. **Inspectable before sending, trustworthy after sending**: Before a costly or complex call, users can see the context composition, order, and budget.
5. **Cloud sync and portability matter equally**: Accounts let users continue exploring across devices, while import and export remain first-class capabilities so data is not locked into one deployment.
6. **Free model choice with clear credential boundaries**: Users can choose system models, admin-granted models, or their own models; credentials are isolated by source, and admins cannot read user-owned model keys through the admin console.
7. **The graph must be readable while allowing view adjustments**: The canvas uses automatic layout by default to keep relationships clear, while allowing users to drag nodes, resize nodes, and show summaries based on actual available space; adding new nodes does not overwrite existing manual layout.

---

## 3. Goals and Non-Goals

### 3.1 Product Goals

| ID | Product goal | Verifiable result |
|---|---|---|
| G1 | Continue exploring from any completed node without contaminating sibling branches | The request context for any child node contains only its ancestor chain and no sibling branch text |
| G2 | Explicitly merge multiple completed exploration paths | Users can create, continue from, re-merge, and export merge nodes with source structure; there is no fixed upper limit on the number of sources |
| G3 | Users can understand the entire exploration graph and current context | The canvas highlights the ancestor chain; merge previews show common context and each source branch; the outline locates nodes |
| G4 | Provide actionable feedback before context becomes too long or a call fails | Budget warnings and blocking rules exist; stopped, failed, and interrupted generations retain partial content and can be retried |
| G5 | Results can be retained, migrated, and accessed across devices | Signed-in accounts can resume threads on different devices; users can export current context, subtrees, model summaries, and account backups, and restore them completely |
| G6 | Account isolation and call boundaries are clear | Accounts cannot see each other; model calls send only the current context; keys are used only server-side and do not appear in browser responses or export files |
| G7 | Model sources can be freely selected and governed per user | Users can freely choose among system models, admin-granted models, and user-owned models; each node records the actual model; admins can configure models and grant them to specific users |

### 3.2 Success Criteria

Because the current version does not collect remote behavioral data by default, task completion and usability testing are the success criteria:

- After obtaining at least one available model, a new user can send a first question and branch from a node without reading documentation.
- Users can use different models at different nodes in the same thread and always see the actual model used by each node.
- A model granted by an admin to a specific user is visible only to that user; after revocation, historical nodes remain viewable and exportable.
- User-owned model keys never appear in the admin console, browser responses, export files, or normal runtime logs.
- Users can explain within one screen what a merge will include, in what order it will be read, and roughly how much context it will consume.
- Users can see that common ancestors appear only once and understand that the two branches did not occur sequentially in time.
- Users can recover the same node after going offline, closing the page, or actively stopping generation without rebuilding the entire branch.
- The same account signed in on two browsers or devices sees consistent threads, nodes, and generation results.
- Account A cannot read or modify any data belonging to Account B through pages, APIs, or export features.
- An exported account backup can be restored completely after clearing account data without losing nodes, relationships, titles, statuses, or usage information.
- At a scale of 1,000 nodes in a single thread, canvas browsing, selection, and outline navigation remain usable.
- Users can drag nodes to change relative positions, resize nodes to see more question and rendered Markdown answer summary content according to available space, open a node context menu to add a child or view details, see new child nodes placed near their parent without overlapping existing nodes, restore the layout in the current browser after refresh, and add new nodes without resetting existing manual layout.

### 3.3 Non-Goals

The current version explicitly does not include:

- Team spaces, multi-user collaboration, comments, real-time sharing, or fine-grained permissions
- Agent autonomous execution, tool calls, or web search
- Knowledge bases, RAG, vector retrieval, or automatic external source citations
- Rich-text editing, embedded web pages/cards in nodes, or freehand drawing
- Editing questions or answers of completed nodes, or regenerating completed answers in place
- Dedicated mobile or tablet adaptation
- Cross-thread node references or cross-thread merges
- Dual-chain comparison mode or automatic branch recommendations
- Custom system prompts or automatic model routing
- Third-party product analytics or advertising tracking
- Offline editing or new conversations created while disconnected
- Operations admin consoles beyond model configuration and user-grant administration, billing systems, or model quota settlement

---

## 4. Users and Usage Scenarios

### 4.1 Target Users

**Primary users**: Independent users who need to systematically learn or research complex topics, such as engineers, researchers, product managers, and technical students.

Typical characteristics:

- They already use large models to assist with learning or analysis and are willing to configure their own model services.
- They frequently encounter situations where one question splits into multiple explanations or paths.
- They care about whether context is contaminated, whether answers have clear evidence, and whether call costs are controllable.
- They care about data privacy, want data hosted by their own deployment or a trusted cloud service, and want to export it at any time.
- They can accept desktop graph interaction and do not require mobile support.

**Deployment administrators**: Responsible for configuring system models, granting models to specific users, enabling or disabling models, and revoking grants; they do not participate in managing normal users' conversation content.

**Users not suitable for the current product**: Users who only need ordinary chat, users whose deployment provides no available system model and who do not want to configure their own model, and scenarios that require team co-editing or automatic web research.

### 4.2 Jobs To Be Done

1. When I am learning a concept and a new question arises, I want to branch directly from my current understanding so that old questions do not affect new ones.
2. When I have two explanations or two implementation paths, I want to pursue them in parallel and know at any time what background they share.
3. When multiple paths each reach conclusions, I want to explicitly merge them under one question so the model can compare and synthesize based on common context.
4. When context grows long or I am about to switch models, I want to see what will be included, in what order, and whether it exceeds the window before sending.
5. When generation fails or I stop it, I want to retain existing content and recover in place without losing the exploration structure.
6. When I switch between devices, I want to sign in to the same account and continue viewing and asking questions without relying on one computer.
7. When a learning session ends, I want to export trustworthy context, a complete subtree, or a structured summary, and back up all account data at any time.
8. When I have multiple available models, I want to freely choose before each question and have each node retain the model it actually used.
9. When I am an administrator, I want to configure system models and grant them per user without accessing users' private model keys or conversation content.

### 4.3 Typical Scenarios

**Scenario A: Sequential deep dive**

A user starts with "RDMA introduction" and continues asking questions to form a main chain. Each new node inherits only the ancestors of the main chain and does not include other experimental branches.

**Scenario B: Parallel exploration from any node**

At "Memory registration MR", the user continues with "MR lifecycle" and also branches from the same node with "How is MR registration expressed in verbs?". Both paths share "Memory registration MR" and earlier background, but neither enters the other's context.

**Scenario C: Merge multiple branches**

After both paths are completed, the user selects both endpoints and starts a merge question: "What are the ordering constraints between MR registration and QP state transitions?" The merge panel shows the common background, both source branches, and the reading order. The model receives context with source structure instead of a chat transcript pretending to be linear.

**Scenario D: Continue asking or merge again**

After the merge node completes, the user can continue asking questions along it. Subsequent questions retain the previous merge source structure, and the new merge node can also serve as a source for another merge.

**Scenario E: Continue across devices**

A user starts a long-running generation task on a home computer and closes the page. The next day, they sign in to the same account on a work computer. The task has already completed server-side, so the user can read the result and continue asking; the other device shows the same latest state.

**Scenario F: Inspect, export, and back up**

Before sending, the user inspects the context and token budget that will enter the model. After completion, the user exports Markdown for the current context or the entire exploration subtree, or asks the model to generate a summary with numbered citations for a selected scope. The user can also export the current canvas viewport as an SVG vector graphic or vector PDF for documents, reviews, or further editing. The user can also export account data JSON as a backup.

**Scenario G: Choose a model per node**

In one thread, the user creates the root node with a system model, branches from the root with their own model, and then merges the two branches with an admin-granted model. Each node inspector shows the model actually used; switching models affects only new nodes and does not change completed nodes.

**Scenario H: Admin-granted model**

An administrator configures a model in the admin console and grants it only to User A. User A sees the admin-granted model in the model selector, while User B cannot see or call it. After the administrator revokes the grant, User A can no longer use it for new nodes, but existing nodes remain viewable and exportable.

---

## 5. Core Concepts and Product Semantics

### 5.1 Terminology

| Term | Definition |
|---|---|
| Account | A user's sign-in identity that owns one isolated personal workspace; the current version provides no sharing between accounts |
| Personal workspace | All threads, nodes, personal model configurations, and data settings owned by an account; different accounts are strictly isolated |
| Thread | An independent canvas in a personal workspace, containing one or more root nodes and multiple conversation nodes connected by parent-child relationships |
| Node | One question and its answer; the basic unit of the canvas and exports |
| Parent / Child node | The completed node a new node is based on is the parent; the new node is the child |
| Root node | A question node with no parent; a thread may contain one or more root nodes, and different roots have no edge between them and do not inherit each other's context |
| Branch | A new path formed by continuing from a node to create a child; the same parent can have multiple children |
| Ancestor set | All nodes reachable by following parent relationships upward from a node, excluding the node itself |
| Merge node | A node with at least two completed nodes as sources and a new question; there is no fixed upper limit on source count |
| Source | A parent node selected when creating a merge node |
| Common context | Ancestor nodes inherited by all merge sources, appearing only once in the context |
| Source context | Nodes contributed by a source outside the common context, including its internal merge structure |
| Context packet | The structured context actually sent to the model: common context, each source context, and the current question |
| Current context | All content in the context packet when a selected node is completed; the selected node itself is included |
| Subtree | All descendants reachable by following child relationships downward from a selected node |
| Available model | The set of models the current user can select, combining system models, admin-granted models, and user-owned models |
| System model | A model configured by the deployer and available to all eligible users; the server manages its key |
| Admin-granted model | A model configured by an administrator and available only to specified users; the server manages its key |
| User-owned model | A model for which the user configures the service URL, model name, and key; usable only by that user |
| Node model | The model actually selected and used to generate a node's answer when the node was created; stored with the node |
| Default model | An optional initial selection set by the user; it does not prevent changing to another available model for each node |

### 5.2 Context Semantics

For any target node, the content visible to the model consists of:

1. The target node's common background and ancestor content, with shared ancestors appearing only once.
2. If a merge node exists on the path, the source grouping, source order, and nested merge structure at the time of that merge must be preserved.
3. The target node's own question and answer.
4. The new question added when making the next request.

The following content never enters the context:

- Sibling branches outside the current path.
- Deleted nodes.
- Threads unrelated to the current node.
- UI state, selection state, timestamps, random identifiers, or sidebar information.

### 5.3 Merge Semantics

Merging does not simply concatenate several conversations into a long text; it creates a new reasoning node:

```text
Common context (appears once)
  |- Source 1: source context (may contain nested merge structure)
  |- Source 2: source context (may contain nested merge structure)
  \- ...
Merge question
  \- Merge answer
```

Product requirements:

- A merge node must carry a new question; the current version does not support "aggregate only, no question" merges.
- A merge requires at least two sources; there is no fixed upper limit, and users decide how many paths to add or remove.
- When selected sources have ancestor-descendant relationships, the system must indicate the containment and explain that the context will not be expanded twice, but must not automatically remove or rewrite the user's selection; the user decides what to keep or remove.
- Common context appears before source contexts; sources are read in the order confirmed by the user in the merge panel.
- Source order affects the model's reading order, so it is part of merge identity and must be stored with the node.
- A merge answer belongs only to the merge node and does not modify any source branch.
- After completion, a merge node can serve as a normal parent or as a source for another merge.
- Nested merges must preserve their original source boundaries and must not be flattened into ordinary history during an outer merge.

### 5.4 Node Record Semantics

- Once a node is completed, its question and answer become an immutable conversation record.
- Only the display title may be changed to make the canvas easier to read; title changes do not alter the original question or answer.
- To ask a different question, create a new branch from the original parent node.
- Nodes that are generating, stopped, failed, or interrupted are not valid context and cannot continue, merge, or export.
- Retrying a stopped or failed node applies only to unfinished nodes and regenerates the answer within the original node.

### 5.5 Account, Cloud, and Synchronization Semantics

- Each account owns one isolated personal workspace; threads, nodes, titles, personal model configurations, and usage all belong to that account.
- Cloud data is the authoritative copy. The same account signed in on different browsers or devices sees the same thread and node data.
- The current version supports cross-device synchronization, not real-time multi-user collaboration, and does not support sharing threads between accounts.
- Normal editing follows a "last valid write wins" interaction expectation, but clients must not silently overwrite newer server changes with stale state; on conflict, prompt the user to refresh and retry.
- Generation jobs run server-side. Closing the page, switching threads, or changing devices does not cancel the task; users can view progress, stop tasks, and read results on any device.
- If a service failure prevents a job from continuing, the node enters "interrupted" or "generation failed", retains generated content, and allows in-place retry.
- The current version does not provide offline editing. When the network is unavailable, the UI clearly shows offline status and blocks actions that would modify server state; entered drafts may be kept in the current page and submitted by the user after connectivity returns.

### 5.6 Model Sources, Grants, and Selection Semantics

- A user's available models come from three sources: system models, admin-granted models, and user-owned models. All three appear in the same selector and are clearly labeled with their source.
- Each normal question, merge question, and model summary independently selects one available model. The default may be the user's default model or the last-used model, but the user can freely change it before submission.
- Each node stores the model actually used, including model name, source, model identifier, and the context window and max output parameters used at generation time. After completion, the model record cannot be modified.
- Switching models affects only nodes created afterward and does not rewrite completed nodes' question and answer content, model records, or usage.
- Administrators can create, edit, enable, and disable system models and admin-granted models in the admin console; system models are available to all eligible users, while admin-granted models are available only to specified users. Grant changes affect only new calls and do not affect completed nodes.
- If a model is disabled or a grant is revoked during generation, the in-flight call completes with the model configuration from when it started; the model can no longer be used for new nodes. Retrying an unfinished node requires selecting a currently available model.
- Keys for system models and admin-granted models are managed by the server; keys for user-owned models are managed by that user. Both types are encrypted at rest and never echoed, and the admin console must not display or read user-owned model keys.
- When a user has no available models, they can still browse, organize, import, and export data, but cannot start generation; they can add a user-owned model or wait for an admin grant.
- The current version uses manual model selection and does not provide automatic model routing or model quota settlement.

---

## 6. Scope and Priority

| Module | Capability | Current version | Later version |
|---|---|---:|---:|
| Accounts | Email registration, email verification, login, logout, password recovery | Yes |  |
| Accounts | Personal workspace, account isolation, cross-device cloud sync | Yes |  |
| Accounts | Change password, account data export, account deletion | Yes |  |
| Accounts | Admin account, model configuration, and per-user grant console | Yes |  |
| Accounts | OAuth login, SSO, account merging, team spaces |  | Yes |
| Workspace | Cloud thread list, create, rename, delete, switch | Yes |  |
| Workspace | Account data backup and restore | Yes |  |
| Canvas | Node and edge rendering, zoom, pan, fit view | Yes |  |
| Canvas | Automatic layout, ancestor-chain highlight, multi-select, box selection | Yes |  |
| Canvas | Outline view and node navigation | Yes |  |
| Canvas | Free node dragging, drag resizing, space-adaptive content, and node context menu | Yes |  |
| Conversation | Create multiple root nodes, continue from any completed node | Yes |  |
| Conversation | Streaming answers, stop, partial retention on failure, in-place retry | Yes |  |
| Conversation | Read-only Markdown rendering and raw-text copy | Yes |  |
| Conversation | Edit completed Q&A, regenerate completed answers |  | Yes |
| Merge | Multi-select at least two sources, containment indication | Yes |  |
| Merge | Source ordering, common-context preview, nested merges | Yes |  |
| Merge | Duplicate merge prompt, context budget blocking | Yes |  |
| Context | Pre-send preview, sibling-branch exclusion explanation | Yes |  |
| Context | Token usage, budget warnings, optional cost estimates | Yes |  |
| Context | Summary nodes and manual context compression |  | Yes |
| Export | Current-context Markdown, subtree Markdown | Yes |  |
| Export | Current-viewport vector SVG and vector PDF | Yes |  |
| Export | Model-generated summaries, account data JSON backup and restore | Yes |  |
| Management | Rename title, delete node and its subtree | Yes |  |
| Management | Global search, batch organization, node tags |  | Yes |
| Analysis | Dual-chain comparison mode, branch diff view |  | Yes |
| Models | System models, admin-granted models per user, user-owned models | Yes |  |
| Models | Per-node model selection, node actual-model record, connection test | Yes |  |
| Models | Admin model configuration, enable/disable, per-user grants and revocation | Yes |  |
| Models | Automatic model routing, model quotas, and billing |  | Yes |
| Extensions | Cross-thread references, team collaboration, real-time multi-user sync, native mobile apps |  | Yes |

---

## 7. Information Architecture and Interface Structure

### 7.1 Main Interface

Branch Chat is a cloud-deployable desktop single-page application. Unauthenticated users enter the account flow; after signing in, the canvas is primary and other panels open around the current context:

```text
+----------------------------------------------------------------------+
| Top bar: Current thread | Canvas/Outline | New canvas | Export | Sync | Account |
+--------------+---------------------------------------+---------------+
| Threads      |                                       | Node inspector|
|              |               Conversation canvas     |               |
| + New canvas |                                       | Title / Q&A   |
|              |      [Node] -- [Node] -- [Node]       | Sources/Usage |
| Thread A     |                 +-- [Node]            | Context preview|
| Thread B     |                                       | Actions       |
|              |                                       |               |
+--------------+---------------------------------------+---------------+
| Multi-select bar (only during multi-select): N sources | Merge | Clear |
+----------------------------------------------------------------------+
```

### 7.2 Main Areas

**Thread sidebar**

- Shows thread titles, last-updated times, node counts, and generation status.
- Supports creating new canvases, switching, renaming, and deleting threads.
- Can be collapsed to give the canvas more space.
- Shows the current account entry and logout action at the bottom.

**Top bar**

- Shows the current thread title and allows renaming it in place.
- Provides canvas/outline switching, new canvas, export, sync status, settings, and account menu entries.
- Shows active generation status for the current thread without blocking users from viewing other nodes.

**Conversation canvas**

- Defaults to left-to-right progression; child branches from the same parent expand vertically.
- Nodes are connected by directed edges; merge nodes show multiple incoming edges.
- Supports zoom, pan, fit view, single selection, multi-select, and box selection; nodes can be dragged freely, and selected nodes can be resized by dragging edges or corners, with answer summaries inside cards rendered as read-only Markdown and adapting to available space; new child nodes appear near the right side of their parent and avoid existing nodes; each edge's source and target endpoints can be adjusted by dragging connection handles on any of the four node sides, and handles can switch sides while dragging, with edges rerouting in real time; right-clicking a node opens the node action menu.

**Node inspector**

- Opens on the right and shows the full question, full answer, actual model and its source, token usage, creation time, merge sources, and status.
- Provides continue, view context, export, rename, retry, stop, delete, and other actions.
- Renders answers as read-only Markdown and supports copying the raw Markdown.

**Merge panel**

- Opens before merging and is the only confirmation interface for a merge operation.
- Shows sources, common context, ordered source contexts, the model selector, budget, and the question input.

**Settings**

- Account and security, available models, personal model management (service URL, context window, max output, optional pricing), default model, data management, privacy notice, and account deletion.
- The available-model list shows model name, source (system-provided, admin-granted, my models), context window, and availability status.

**Admin console**

- A separate entry from the normal user canvas, accessible only to administrator accounts.
- Shows the model catalog and allows creating, editing, enabling, and disabling system models or admin-granted models, configuring display name, service URL, model name, context window, max output, optional pricing, and key.
- System models are available to all eligible users; admin-granted models select specific users and allow viewing granted users and revoking grants.
- After saving, a key is shown only as a mask and cannot be read back in plaintext by administrators; the console does not provide a view of user conversation content or user-owned model keys.

**Account pages**

- Login, registration, email verification, forgot password, reset password, and logout.
- Registration uses email and password; after signing in, users enter their personal workspace.
- The account menu shows the signed-in email, account settings, and logout entry.

### 7.3 Empty and Unavailable States

- **Not signed in**: Enter the login page and allow switching to registration, email verification, or password recovery; do not display any account data.
- **First sign-in with no available models**: Show system models, admin grant status, and the entry to add a user-owned model; allow importing an account backup to view data first, but disable all generation actions.
- **Currently selected model unavailable**: Keep the question draft, indicate that the model was disabled or the grant was revoked, and require selecting a currently available model before submission.
- **Configured but no threads**: Show the empty-thread entry and allow entering the first question directly.
- **Thread exists but has no nodes**: Show the question input in the center of the canvas; submitting creates the root node.
- **Thread exists and already has nodes**: The canvas toolbar provides an "Add root node" action; the new root has no parent-child or source relationship with existing nodes, and contexts do not inherit from each other.
- **Offline or service unavailable**: Show a clear status, block actions requiring server writes, keep the current page draft, and allow retry after reconnecting.
- **Current node incomplete**: Disable actions that depend on complete context, such as continue, merge, export current context, and generate summary, and explain why.
- **No node selected**: Collapse the inspector; no context-related actions are available.
- **Fewer than two valid sources selected**: Hide or disable "Merge question" and explain that at least two completed nodes are required.

---

## 8. Core User Flows

### 8.1 First Use

1. The user opens the application, registers an email and password, and completes email verification.
2. After signing in, the user enters their personal workspace; system models and models already granted by an administrator appear directly in the available-model list.
3. If there are no available models, the user can add their own OpenAI-compatible model by entering the service URL, model key, model name, context window, and max output length, or wait for an admin grant.
4. The user can test the connection and select a default model; after success, enter the default empty thread.
5. The user selects a model for this request and enters the first question; after submission, the root node appears immediately, records the selected model, and enters generating; once complete, the user can continue, merge, and export.

### 8.2 Sequential Deep Dive and Branching

1. The user single-clicks a completed node, and the canvas highlights its ancestor chain.
2. The user presses Enter or clicks "Continue question", and the inspector or bottom input area opens.
3. The user selects a model for this request and enters a question; the UI shows the estimated context and budget, and the user submits.
4. A child node appears immediately and begins generating; selection of other nodes is unaffected.
5. The user can switch to another node or thread or close the page; server-side generation continues, and the latest progress appears after reopening.
6. To explore another path, the user returns to the same parent and continues again, forming a sibling branch.
7. To start a topic unrelated to the existing conversation on the same canvas, the user clicks "Add root node" and submits a question, creating an independent root with no parent-child or source relationship to existing nodes.

### 8.3 Merge Multiple Branches

1. The user uses `Cmd/Ctrl + click` or box selection to select at least two completed nodes.
2. If the selection contains ancestors and descendants, the UI keeps all selections and marks the containment relationship, explaining that context will not be expanded twice; the user decides whether to keep or remove sources, and the system does not automatically collapse them.
3. The user clicks "Merge question" to open the merge panel.
4. The panel shows common context, each source's additional content, the model reading order, and the model selector; the user can remove sources, move sources up or down, and independently choose the model for this merge.
5. The user enters a question and reviews token budget and duplicate-merge prompts.
6. After submission, a merge node is created and an answer is generated; once complete, the user can continue asking or merge again.

### 8.4 View and Export

1. The user selects a completed node and opens "View context" in the inspector.
2. The UI groups the content to be sent as "common context -> sources -> current question" and lists summaries of excluded sibling branches.
3. The user chooses to export current context, export subtree, generate summary, or export account data backup.
4. Before generating a summary, the UI shows the scope, selected model, and pre-call notice; after generation, the user can preview and download it, and it is not automatically written to the canvas.

### 8.5 Failure, Stop, and Recovery

1. During generation, the user can click "Stop"; on failure, a brief error reason is shown.
2. The partial answer received is retained in the node, and the node is marked "stopped" or "generation failed".
3. The node cannot serve as a parent or merge source; the user can retry or delete it.
4. After clicking retry, the UI warns that the model will be called again and billed; retry uses the original model by default, or requires selecting a currently available model if the original is unavailable; after confirmation, the answer regenerates within the original node and records the actual model.
5. If the page is closed, the server-side task continues; if a service failure prevents the task from continuing, reopening shows the node as "interrupted", retaining partial content and allowing retry.

### 8.6 Backup and Restore

1. The user exports account data JSON from settings; the file contains the account's threads, nodes, relationships, titles, statuses, usage, product settings, and personal model configuration metadata, and contains no model keys, admin grant relationships, or login credentials.
2. On import, validate file version, structure, node references, and relationship integrity first.
3. If validation fails, current account data is not modified, and a comprehensible list of errors is shown.
4. If validation succeeds, the user confirms "Replace current account data"; after import, the account's threads and personal model configuration metadata are replaced as a whole, personal model keys must be entered again, and system models and admin grant relationships are unaffected.

### 8.7 Continue Across Devices

1. The user signs in on another device with the same account and sees the same thread list, nodes, and generation statuses.
2. After opening a thread, server-completed or in-progress tasks are shown with their latest status.
3. The user can view progress, stop tasks, continue asking, or export results.
4. If two devices modify the same object concurrently and one uses stale state, the server rejects silent overwrite and the UI prompts the user to refresh and retry.
5. The current version does not provide real-time multi-user collaboration; other accounts cannot view or join the workspace.

### 8.8 Admin Model Configuration and Grants

1. An administrator signs in to the admin console and opens the model catalog.
2. The administrator creates or edits a model, entering the service URL, model name, context window, max output length, optional pricing, and key; system models are available to all eligible users, while admin-granted models select specific users.
3. After saving, only users within the availability scope see the model in their available-model list; the key is shown only as a mask in the admin console.
4. The administrator can disable a model or revoke a specific user's grant; existing nodes retain their model records and remain viewable and exportable, while in-flight calls complete using the configuration from when they started.
5. The admin console does not display user conversation content or display or return user-owned model keys.

---

## 9. Functional Requirements

### FR-1 Workspace and Threads

- FR-1.1 On first visit, unauthenticated users must register and sign in; after signing in, if no models are available, guide the user to add a user-owned model or view admin grant status, and allow skipping configuration to import or browse existing data.
- FR-1.2 Each account owns an isolated personal workspace in which multiple threads can be created; each thread is an independent canvas, and nodes and context are not shared across threads.
- FR-1.3 New threads are empty by default and titled "New thread"; after the first root node completes, if the user has not renamed it manually, automatically change the title to that root's truncated question text; later root nodes do not overwrite the title.
- FR-1.4 Users can rename, switch, and delete threads; before deletion, stop any generation tasks in the thread, show the node count, and require confirmation.
- FR-1.5 The thread sidebar shows last-updated time, node count, and generation status; default sorting is by last-updated time descending.
- FR-1.6 Switching threads does not interrupt generation in the original thread; the original thread shows active status in the sidebar.
- FR-1.7 Each thread allows at most one generating node at a time; during generation, no new generation can start in that thread, but users can view and switch nodes and threads.
- FR-1.8 Thread and node data is automatically saved to the server; the same account signed in on another device or browser can read the same data.
- FR-1.9 When multiple clients of the same account modify data concurrently, the server must not be silently overwritten by stale client state; on conflict, prompt the user to refresh and retry.

### FR-2 Nodes and Generation

- FR-2.1 The first question in an empty thread creates the root node; a thread that already has nodes can also add independent root nodes; no invisible placeholder node is created.
- FR-2.2 Only completed nodes can serve as parents for continuing questions. Any completed node can have multiple children.
- FR-2.3 Users can start a continuing question through node actions, by pressing Enter after selection, or from the inspector input; before submission, the user can select the model for this request from currently available models.
- FR-2.4 After submission, immediately create a child node, record the selected model, and enter generating status; stream the answer as generation progresses.
- FR-2.5 When the answer completes, the node enters "completed", and its question and answer become a stable record; only the title may be modified.
- FR-2.6 During generation, provide a stop action. Stop requests apply to the server-side task; after stopping, retain received content, set the node to "stopped", and do not mark it completed.
- FR-2.7 On request failure, retain received content, show "generation failed" and a brief error reason, and provide retry and delete.
- FR-2.8 Retry applies only to stopped, failed, or interrupted nodes; retry uses the original model by default, or requires selecting a currently available model if the original is unavailable; regenerate the answer within the same node and warn next to the action that the model will be called again. After a successful retry, the node enters "completed" and records the model actually used.
- FR-2.9 Generating, stopped, failed, and interrupted nodes cannot be used as parents, merge sources, or export targets.
- FR-2.10 Generating nodes continue executing server-side; switching nodes or threads, closing the page, or changing devices does not cancel the task. After reopening, read the latest status; only when a service failure prevents the task from continuing does the node become "interrupted", retaining partial content and allowing retry.
- FR-2.11 Render node answers as read-only Markdown; support copying raw Markdown and do not provide rich-text editing.
- FR-2.12 Each completed node records the actual model name, source, model identifier, context window and max output parameters used at generation time, input/output token usage, and actual or estimated call cost; the UI must distinguish "estimated" from "actual values returned by the service".
- FR-2.13 Each node can independently select a model; parent-child, sibling, and merge nodes are not required to use the same model. Completed nodes' model records cannot be modified, and switching models affects only new nodes.

### FR-3 Canvas and Navigation

- FR-3.1 The canvas defaults to a left-to-right hierarchical layout; parent-child relationships are represented by directed edges, and merge nodes show multiple incoming edges.
- FR-3.2 Support zoom, pan, and fit view; use automatic layout by default; when adding normal child nodes or merge nodes, position only the new node incrementally, preserving existing nodes' manual positions and sizes rather than rearranging the whole canvas. Place new normal child nodes near the right side of their parent, vertically aligned with the parent; place new merge nodes near the right side of their sources, vertically centered on the sources; new nodes must not overlap existing nodes and should shift vertically to the nearest free position on collision.
- FR-3.3 Single-clicking a node selects it and highlights its ancestor chain; unrelated nodes are visually de-emphasized but not hidden.
- FR-3.4 Support `Cmd/Ctrl + click` multi-select and `Shift + drag empty area` box selection; during multi-select, show a top action bar with valid source count, merge entry, and clear selection.
- FR-3.5 Double-clicking a node opens the inspector; pressing Enter with a completed node selected opens the continue-question input. When focus is in an input field, Enter must not trigger canvas shortcuts.
- FR-3.6 Support switching between canvas and outline views. The outline is always accessible from the top; after a thread reaches 50 nodes, recommend the outline with a non-blocking prompt.
- FR-3.7 The outline displays node titles, statuses, and merge indicators in parent-child hierarchy; nodes with children can collapse or expand all of their descendants and are expanded by default; clicking a node centers the canvas on it and selects it.
- FR-3.8 Nodes can be freely dragged; after selection, drag edges or corners to resize width and height within 180x108 to 560x480. Cards must allocate content space based on actual available width and height, keeping the title and question first; whenever space remains, show the rendered Markdown answer summary and token information, and truncate only when content actually exceeds the boundary instead of hiding content solely because it falls into a lower density tier. Render answer summaries as read-only Markdown with dangerous HTML and scripts sanitized, without showing raw Markdown markers. Manual positions and sizes are stored per thread in the current browser and restored after refresh or reopening; they are not written to server thread data, exports, or account backups, and do not sync across devices.
- FR-3.9 Support right-clicking a node to open a context menu with "Add child node" and "View details" actions. Only completed nodes can add child nodes; disable the corresponding item for unfinished nodes and explain why. The menu must select the right-clicked node and close when the user clicks outside, clicks an empty canvas area, or presses Escape.
- FR-3.10 Each edge's source and target endpoints can be dragged independently among the top, right, bottom, and left sides of the corresponding node, and positioned along the current side. Connection handles store both their side and relative position along that side, so edges continue to follow the saved connection point when the node moves or resizes. Dragging a connection handle must not trigger node dragging or canvas panning. Connection handle positions are stored per thread in the current browser and restored after refresh or reopening; they are not written to server thread data, exports, or account backups, and do not sync across devices.
- FR-3.11 Support exporting the current viewport as an SVG vector graphic or vector PDF. The exported area is strictly clipped to the visible viewport at export time, preserving node positions, sizes, visible content, edge connection sides and ratios, and selected, ancestor, and dimmed visual states; only nodes and edges intersecting the viewport are included, and controls, context menus, and connection handles are excluded. Output filenames use `<thread-title>-当前视野-<YYYY-MM-DD>.svg` or `.pdf`; exporting must not change selection, node layout, or server data.

### FR-4 Multi-Select and Merge

- FR-4.1 Merge sources must belong to the current thread, be completed, and total at least two. Ancestor-descendant relationships among sources are allowed.
- FR-4.2 When users multi-select nodes and select both an ancestor and its descendant, the system must keep the selection, mark the containment relationship, and explain that contained sources will not be expanded twice in context; the system must not automatically remove or replace user selections. Users may remove sources themselves; disable merge when fewer than two sources remain.
- FR-4.3 There is no fixed upper limit on merge sources. The system must not block selection, disable submission, or show system warnings because of source count alone; merge submission is constrained only by at least two sources, valid source status, non-empty question, and context budget.
- FR-4.4 The merge panel must show:
  - A source list where each source shows endpoint title, number of nodes added by that source, and remove/reorder actions.
  - A common-context list labeled "appears once".
  - Source contexts arranged in final reading order; nested merges are preserved through indentation or grouping.
  - A model selector showing model name, source, context window, and max output length.
  - Estimated input tokens, available input budget, and usage ratio for the currently selected model.
  - A required question input.
- FR-4.5 Source order defaults to selection order; users can adjust it with move-up and move-down buttons, and preview and budget update in real time after adjustment.
- FR-4.6 A merge question cannot be empty after trimming leading and trailing whitespace.
- FR-4.7 After submission, create a merge node, establish relationships in the source order confirmed by the user, and enter generating with the model selected in the merge panel; the merge node's answer must not be written back to any source branch.
- FR-4.8 Merge nodes in the canvas and outline must have an indicator distinct from normal nodes and show all sources and their order in the inspector.
- FR-4.9 A completed merge node can continue as a normal parent or participate in another merge; nested merge source boundaries must be preserved.
- FR-4.10 Duplicate merge detection uses "ordered source set + question after trimming leading and trailing whitespace". If an identical merge node already exists, offer "Open existing node" and "Create new anyway" side by side and let the user choose; the system must not automatically open, reuse, or overwrite. If sources are the same but the question differs, allow creating a new node directly with a lightweight notice.
- FR-4.11 The merge panel can remove sources; when fewer than two valid sources remain, disable submission.
- FR-4.12 Closing or canceling the merge panel must not create nodes or alter existing relationships.
- FR-4.13 The model used by a merge node and the models used by source nodes are independent; switching the model before merging must recalculate budget using the new model's context window.

### FR-5 Context Preview and Budget

- FR-5.1 Before any normal question, merge, or summary generation, the UI must provide an expandable context preview.
- FR-5.2 The preview must show the final model reading order: common context, each source context, and the current question; source order must match the submitted content.
- FR-5.3 The preview must explicitly list titles and counts of sibling branches excluded from the current context and state "displayed only, not sent".
- FR-5.4 The preview is the authoritative description of what is sent: apart from token numbers being estimates, the node set, source grouping, and order confirmed by the user must match the actual request.
- FR-5.5 The node inspector and merge panel show estimated input tokens, available input budget, and usage ratio for the currently selected model. Available input budget = selected model context window - max output length reserved for this answer; recalculate immediately after switching models.
- FR-5.6 Budget status has four levels:
  - Below 70% of available input budget: normal.
  - At least 70% and below 90%: yellow warning indicating context is long.
  - At least 90% and not exceeding 100%: red warning indicating proximity to the limit.
  - Above 100%: block submission and provide suggestions such as shortening the path, reducing merge sources, branching from an earlier node, or switching to a model with a larger window.
- FR-5.7 After generation completes, prefer actual token usage returned by the model service; when unavailable, show estimates and clearly label them.
- FR-5.8 Pricing for user-owned models is entered by the user; pricing for system models and admin-granted models is configured by administrators and shown to eligible users; when pricing is configured, estimated cost may be shown; otherwise show only tokens, not amounts. Actual billing is determined by the model provider.
- FR-5.9 Text sent to the model contains only stable conversation content, source structure, and the current question; timestamps, random identifiers, selection state, or other UI state must not be injected.
- FR-5.10 Global system instructions are fixed in the current version and not user-editable; branch sources and merge relationships must be explicitly supplied with the context and must not rely on users explaining them in the question.

### FR-6 Export and Backup

- FR-6.1 **Export current context**: Available only for completed nodes; outputs Markdown.
  - The header includes thread title, target node title, export time, node count, source count, and token usage.
  - The body is numbered according to the common context and source structure in the context preview; each node includes title, original question, original answer, and actual model used.
  - Merge nodes preserve source titles, source order, and nested source grouping.
  - At the end, a separate appendix lists titles and counts of sibling branches excluded from context and clearly marks them "not part of context".
- FR-6.2 **Export subtree**: Starting from a completed node, export all descendants. Each node in scope appears once and includes the actual model used; branches are expressed through branch subsections. In-scope sources of merge nodes reference existing nodes by number without repeating full text; out-of-scope sources are labeled "external source" with only title and reference information, not expanded content.
- FR-6.3 **Generate summary**: Users can select "current context" or "current subtree" as the scope and select a currently available model; before calling, show scope, model, and cost notice; after generation, preview first and then allow download.
  - Summary output is fixed as: topic, confirmed conclusions, key mechanisms and mental models, unresolved questions, and what to ask next.
  - Conclusions must include `[n]` node numbers consistent with node numbers in the exported material.
  - Instructions must constrain the model to use only the provided conversation and not add external knowledge; content that cannot be confirmed is marked "to be verified".
  - When generating a summary, send only conversation nodes, source structure, and stable numbering; do not send file metadata such as export time.
  - A summary is an export helper; it is not automatically written to the canvas and does not become a node in the current thread.
- FR-6.4 **Account data JSON backup**: Contains all threads, nodes, parent-child relationships, source order, titles, statuses, model records, usage, product settings, and personal model configuration metadata of the current account; must not contain any model keys, admin grant relationships, login credentials, or other authentication information.
- FR-6.5 **Import JSON**: Validate version, field structure, node references, thread ownership, and relationship integrity first, allowing multiple root nodes in one thread; if validation fails, do not modify existing data. After successful validation, show a summary; after user confirmation, replace the current account's workspace data and personal model configuration metadata as a whole; personal model keys must be entered again, while system models and admin grant relationships remain unchanged.
- FR-6.6 Document exports use recognizable filenames: `<thread-title>-<content-type>-<node-title>-<YYYY-MM-DD>.md` or `.json`; current-viewport vector exports follow FR-3.11; invalid filename characters must be replaced.
- FR-6.7 When the current node is generating, stopped, failed, or interrupted, disable current-context export and summary generation; users can still export completed ancestors or an entire account data backup.

### FR-7 Node Management

- FR-7.1 Users can modify node titles, limited to 1 to 24 characters; default titles are generated by truncating the question, and title changes do not modify the original question.
- FR-7.2 Users can delete any node. When deleting a non-leaf node, the system must explicitly show the number and scope of descendants that will also be deleted and require confirmation; after confirmation, delete the node and its subtree. The system must not disable deletion merely because a node has children.
- FR-7.3 Show confirmation before deletion, including node title, descendant count, and whether long answers are included; after deletion, remove the target node, its subtree, and connected relationships; the current version provides no undo.
- FR-7.4 A root node can be deleted; when descendants exist, confirm according to subtree deletion rules. Deleting one root does not affect other roots in the same thread; the thread returns to an empty state only when no nodes remain.
- FR-7.5 A generating node must be stopped before deletion; stopped, failed, or interrupted nodes can be deleted directly.
- FR-7.6 Original questions and answers of completed nodes cannot be edited; the UI must not provide misleading "Edit question" or "Regenerate" entries.

### FR-8 Model Configuration, Grants, and Privacy

- FR-8.1 The current version supports three model sources: system models, admin-granted models, and user-owned models. Users can freely choose from the currently available model set; the system must not force use of only one category.
- FR-8.2 User-owned model configuration includes display name, OpenAI-compatible service URL, API key, model name, context window, max output length, and optional pricing. Keys are encrypted and stored server-side and shown only as a mask after saving; usable only by that user, and the admin console must not display or read user keys.
- FR-8.3 The admin console supports creating, editing, enabling, and disabling OpenAI-compatible system models and admin-granted models and setting model parameters; system models are available to all eligible users, while admin-granted models are available only to specified users. Granting and revocation are performed server-side; only users within the availability scope see the model in their available-model list.
- FR-8.4 Keys for system models and admin-granted models are encrypted and stored server-side. Administrators can replace keys but cannot read plaintext; keys must not be returned to the browser, written to normal logs, export files, or account backups.
- FR-8.5 Every normal question, merge question, and model summary selects an available model before submission; the selector shows model name, source label, context window, and max output length. The default model can be set by the user, but each node can change to another available model.
- FR-8.6 Each node saves the actual model used (name, source, model identifier, context window and max output parameters used at generation time), token usage, and cost information. Completed nodes' model records cannot be modified; switching models affects only new nodes and does not rewrite historical nodes.
- FR-8.7 If a model is disabled or a grant is revoked during generation, the in-flight call completes with the configuration from when it started; completed nodes remain readable and exportable. Disabled or revoked models no longer appear in new selectors; revalidate model availability before submission, preserve drafts and require reselection when invalid; retrying unfinished nodes requires selecting a currently available model.
- FR-8.8 Provide server-side connection testing; on failure, retain input and show comprehensible errors without exposing full keys to the browser or logs. When a user has no available models, they can still browse, organize, import, and export data, but generation actions are disabled; they can add a user-owned model or wait for an admin grant.
- FR-8.9 The settings page must explain: conversation content is stored in the deployer's cloud and isolated by account; when generation starts, the selected context and question are sent to the model service selected for that node; system/admin models use deployer-held credentials, while user-owned models use user-held credentials; the current version does not provide end-to-end encryption, and the deployer has the data access capability required to operate the service.
- FR-8.10 The admin console provides only model configuration, grants, enable/disable, key replacement, and necessary account lookup; it must not provide a view of user conversation content or user-owned model keys. Admin actions should record necessary audit metadata.
- FR-8.11 Settings provide personal model management: add, edit, test connection, set default, and delete user-owned models. Deleting a user-owned model does not affect completed nodes; unfinished nodes referencing that model must select another available model before retry.
- FR-8.12 Settings provide a data management entry: view account data summary, export account backup, import backup, and clear all thread data. Clearing requires entering a confirmation and clearly states that it is irreversible.
- FR-8.13 Settings remind users: account data is stored in the cloud and should be backed up regularly; deleting an account or clearing data is irreversible, and model keys are never included in backup files.
- FR-8.14 The current version does not integrate third-party advertising or product analytics; the server records only metadata required for authentication, auditing, errors, and billing, and by default does not write full questions, answers, or keys to normal runtime logs.

### FR-9 Accounts, Authentication, and Cross-Device Sync

- FR-9.1 Users can register an account with email and password; after registration, email verification is required before creating threads or starting generation.
- FR-9.2 Support login, logout, forgot password, reset password, and change password; login failures, verification code errors, and reset failures must provide clear messages without leaking sensitive information.
- FR-9.3 User sessions use server-managed login state with an expiration period; after logout, the current session becomes invalid immediately. Sensitive actions such as account deletion and changing or replacing model keys require re-authentication.
- FR-9.4 Normal users can access only their own threads, nodes, search, exports, and personal model configurations; administrators can access only the model catalog, grants, and necessary account lookup, and must not read user conversation content or user-owned model keys.
- FR-9.5 The same account can sign in on multiple browsers or devices. Server data is authoritative; pages should show the latest data after regaining focus or refreshing; the current version does not require real-time push and does not provide multi-user collaboration.
- FR-9.6 Users can delete their account; before deletion, require re-authentication and a confirmation entry. After deletion, the account can no longer sign in immediately, related generation tasks are stopped, and threads, nodes, personal model configurations, that user's admin grant relationships, and login sessions are removed according to the privacy notice and cannot be recovered.
- FR-9.7 The account menu shows the signed-in email, account settings, and logout; account pages must not display other accounts or workspace information.
- FR-9.8 Administrator accounts are initialized by deployment and not created through the normal registration page; administrator and normal user permissions are isolated, and the admin entry is separate from the normal user canvas.
- FR-9.9 System models and admin grant relationships are maintained server-side and do not belong to a normal user account, nor are they imported or exported with user backups.

---

## 10. Key Interaction Specifications

### 10.1 Node Card

Normal nodes and merge nodes share a stable card structure:

| Area | Content |
|---|---|
| Top | Node type and status; merge nodes show a merge indicator |
| Body | Show title, question summary, and rendered read-only Markdown answer summary based on actual available space; truncate only when space is insufficient |
| Bottom | Short model name; token count when the node records token usage and width remains; source order during multi-select |
| Selected state | Clear outline and resize handles; ancestor-chain edges bold and highlighted; unrelated nodes lower opacity but remain visible |
| Merge state | Uses a distinct icon, source-count label, and border or side marker different from normal nodes; must not rely on color alone |

The default node size is 238x118, and after selection it can be resized by dragging within 180x108 to 560x480. Content is allocated based on actual available width and height; compact, standard, expanded, and detailed densities only guide styling and must not hide content that still has space. Truncate only when content actually exceeds the card, and view full content in the inspector. Answer summaries render as read-only Markdown with dangerous HTML and scripts sanitized.

### 10.2 Selection and Canvas Gestures

| Action | Behavior |
|---|---|
| Single-click node | Single-select and highlight its ancestor chain |
| `Cmd/Ctrl + click` | Add to or remove from multi-select |
| Drag node | Freely move the node; edges update with position, and the current browser layout is saved when dragging ends |
| Drag edge or corner of selected node | Resize node width and height; content adapts to size; does not trigger node dragging or canvas panning |
| Drag edge connection handle | Switch the corresponding edge source or target among the node's top, right, bottom, and left sides, and position it along the current side; the edge reroutes in real time; does not trigger node dragging or canvas panning, and saves the current browser layout when dragging ends |
| Right-click node | Select the node and open the node menu for "Add child node" or "View details"; disable "Add child node" for unfinished nodes |
| Press Escape or click outside the menu | Close the node context menu without running a menu action |
| Drag empty area | Pan the canvas |
| `Shift + drag empty area` | Box-select nodes |
| Two-finger scroll / trackpad drag | Pan the canvas |
| Wheel / pinch | Zoom the canvas |
| Click empty area | Clear selection and collapse the multi-select action bar |

### 10.3 Continue-Question Input Area

- Clearly show the parent node title to avoid asking under the wrong node.
- Provide a model selector showing the currently selected model and its source; after switching models, refresh budget using the new model's context window.
- Above the input or in a collapsed row, show "Will include N nodes", selected model, budget status, and "View context".
- Disable the submit button and show the reason when the question is empty, no model is available, the current thread is generating, budget is exceeded, the user is offline, or the session is invalid.
- After submission, close the input area or switch it to current generation progress; on failure, allow retry from both the node and the inspector.
- `Cmd/Ctrl + Enter` submits; `Esc` closes the input area.

### 10.4 Merge Panel

```text
+--------------------------------------------------------------+
| Merge 2 sources and ask a question                     Close |
+--------------------------------------------------------------+
| Sources and reading order                                    |
|  1  Source: MR lifecycle                  12 added  Up/Down/Remove |
|  2  Source: How registration works in verbs  8 added  Up/Down/Remove |
|                                                              |
| Content that will enter the model                            |
|  Common context (appears once)                               |
|    [1] RDMA introduction                                     |
|    [2] Memory registration MR                                |
|  Source 1: MR lifecycle                                      |
|    [3] MR lifecycle                                          |
|  Source 2: How registration works in verbs                   |
|    [4] Basic verbs model                                     |
|    [5] MR registration verbs                                 |
|                                                              |
|  Model: Admin-granted / GPT-X - context 128k                 |
|  Estimated input 4.2k / available input 96k - 4%  Normal     |
|                                                              |
| Question (required)                                          |
| +----------------------------------------------------------+ |
| | What are the ordering constraints between the two paths? | |
| +----------------------------------------------------------+ |
|                                                              |
|                                          [Cancel] [Merge]    |
+--------------------------------------------------------------+
```

Rules:

- The node numbers, grouping, and source order shown in the panel are the exact structure sent to the model.
- The model selector shows currently available models and their sources; the default is the user's default model or last-used model, and it can be freely changed before submission; switching models immediately recalculates budget.
- Common context appears once; each source shows only its own additional content and does not repeat common ancestors.
- Nested merges use indentation or group headings to preserve their source relationships.
- After moving sources up or down or removing a source, list numbering, budget, and duplicate-merge notices refresh immediately.
- At 70% and 90% budget, show yellow and red warnings respectively; when available input budget is exceeded, disable the submit button and provide concrete suggestions.
- The duplicate-merge notice appears below the question input and offers "Open existing node" and "Create new anyway".

### 10.5 Context Preview

- Normal-question preview shows: common ancestor chain, current parent node, and new question.
- Merge preview shows: common context, each source context, and merge question.
- Continuing from a merge node preserves the previous merge node's source structure and does not flatten it again.
- At the bottom, show the "excluded sibling branches" list with only titles and node counts, explicitly stating they will not be sent.
- If the user returns from the preview and changes source order or question, the updated structure must be used before resubmission.

### 10.6 Status Feedback

Each node has at least six lifecycle states:

| Status | Can continue | Can be merge source | Can export | Available actions |
|---|---:|---:|---:|---|
| Generating | No | No | No | Stop, view generated content |
| Completed | Yes | Yes | Yes | Continue, merge, export, rename, delete (non-leaf requires subtree deletion confirmation) |
| Stopped | No | No | No | Retry, delete |
| Generation failed | No | No | No | Retry, view error, delete |
| Interrupted | No | No | No | Retry, delete |
| Deleted | No | No | No | No longer displayed |

### 10.7 Keyboard Shortcuts

| Shortcut | Behavior |
|---|---|
| `Enter` (canvas focused and completed node selected) | Open continue-question input |
| `Cmd/Ctrl + click` | Add to or remove from multi-select |
| `Cmd/Ctrl + Enter` (input focused) | Submit question |
| `Esc` | Close panel, cancel input, or clear multi-select |
| `F` (canvas focused) | Fit current view |
| `Shift + drag` | Box-select nodes |

All shortcuts must yield to text-editing behavior when an input has focus.

### 10.8 Model Selector

- Label sources as "System-provided", "Admin-granted", and "My models"; users can freely choose any currently available model.
- Each model entry shows display name, source, model name, context window, and max output length; user-owned models provide edit and connection-test entries.
- Default selection is the user's default model or last-used model; changing selection affects only the new node and does not modify parent or historical nodes.
- Models that are disabled, revoked, or deleted no longer appear in the selector; if the currently selected model becomes unavailable before submission, retain input and require selecting a currently available model.
- The merge panel and model summary use the same model selector; the node inspector shows the node's actual model and source read-only.

---

## 11. Product Rules, Boundaries, and Exceptions

### 11.1 Product Invariants That Must Always Hold

| ID | Invariant |
|---|---|
| INV-1 | A thread may have one or more root nodes; an empty thread may have no nodes |
| INV-2 | A normal node has 0 or 1 parents; 0 means it is a root node |
| INV-3 | A merge node has at least 2 sources and no fixed upper limit; the system must not automatically remove or rewrite user-selected sources |
| INV-4 | Parent-child relationships cannot form cycles, and all sources must belong to the same thread |
| INV-5 | Only completed nodes can become parents, merge sources, or export targets |
| INV-6 | Sibling branch content never enters the current context |
| INV-7 | Common ancestors appear only once in context; merge source order must be preserved |
| INV-8 | Original questions and answers of completed nodes cannot be modified |
| INV-9 | Deleting a non-leaf node must also delete its subtree and require explicit confirmation; orphan nodes must never be left silently |
| INV-10 | Model keys must never enter exports, backups, error summaries, admin views of user keys, or shareable text |
| INV-11 | All threads, nodes, exports, and user-owned model configurations must belong to exactly one account; cross-account reads or modifications are forbidden; system models and admin grants are maintained server-side |
| INV-12 | Server data is the authoritative copy; stale clients must not silently overwrite changes saved by other devices |
| INV-13 | Plaintext model keys must not be returned to the browser, written to normal logs, export files, account backups, or admin views of user keys |
| INV-14 | Node management choices belong to the user; the system validates only semantics, data validity, and technical boundaries, and must not silently change user selections or decide which nodes to keep |
| INV-15 | Each node must record exactly one actually used model; completed nodes' model records cannot be modified |
| INV-16 | Users can select only currently available system models, admin-granted models, or their own models; grant changes must not rewrite completed nodes |
| INV-17 | The admin console must not display user conversation content or user-owned model keys |

### 11.2 Boundaries and Exception Handling

| Scenario | Product handling |
|---|---|
| Client network drops while the server-side task is healthy | Generation continues server-side; after the page reconnects, synchronize the latest progress and do not automatically retry and bill again because of the disconnection |
| Server-side generation terminates abnormally | Retain received content, enter "interrupted" or "generation failed", and allow in-place retry |
| User actively stops generation | Retain partial content and enter "stopped"; do not treat as completed or as a parent |
| Page closed or device switched during generation | Server task continues; reopening or signing in on another device shows the latest status |
| Another generation submitted in the same thread | Disable submission and show "The current thread is generating; wait or stop it" |
| Multiple devices of the same account modify the same object | Reject writes using stale state and prompt the user to refresh and retry instead of silently overwriting |
| Login session expires | Redirect to login and retain the current page draft; after signing in again, return to the original location and let the user confirm whether to submit |
| Attempt to create, modify, or delete while offline | Block the write and show an offline notice; do not pretend success and do not lose the current page draft |
| Unverified-email account attempts to create a thread or generate | Block the operation and prompt the user to verify email or resend the verification email |
| Select a generating, stopped, failed, or interrupted node | Indicate that the node cannot be a merge source and let the user remove it; the system must not silently replace it with another node, and must revalidate before submission |
| Ancestor and descendant selected together | Keep both and mark the containment relationship, explaining that context will not be expanded twice; the user decides whether to keep or remove them |
| Any number of merge sources selected | Do not block or warn because of source count alone; still show estimated tokens and context budget, and apply budget rules when over budget |
| Same sources and same question | Prompt to open the existing merge node and allow "Create new anyway" |
| Same sources but different question | Allow creation with a lightweight notice that a merge with the same sources already exists |
| Merge context over budget | Disable submission and show the amount exceeded and actionable suggestions |
| Delete a non-leaf node | Explicitly show the number and scope of descendants that will be deleted, then delete the whole subtree after confirmation; the user can cancel |
| Delete a thread | Show the node count and require confirmation; remind the user that they can export a backup first |
| Delete a thread, import a backup, or clear data during generation | Stop active generation first and require confirmation; canceling performs no destructive action |
| Import file is corrupted or contains a cycle | Reject the entire import, list errors, and leave existing data unchanged |
| Import file version is older and cannot be migrated | Reject the import and state the required version |
| Import file contains key fields | Ignore those fields and warn the user; do not overwrite current keys |
| Import another account's backup | Import it only as a data file into the current account; do not change the original account's data or create cross-account links |
| Account A accesses Account B's thread or node identifier | Return unauthorized or not found without revealing whether the object exists or any of its content |
| Admin grants a model to a specific user | The model appears only in that user's available-model list; other users cannot see or call it |
| Admin revokes a model grant or disables a model | It cannot be selected for new calls; in-flight calls complete with their starting configuration; historical nodes remain readable and exportable |
| Admin replaces a key during a model call | The in-flight call uses the starting configuration; subsequent new calls use the new configuration |
| User-owned model key is invalid | The model connection or call fails with a comprehensible error; the user can change the key or select another available model |
| User has no available models | The user can browse, organize, import, and export data; generation actions are disabled, with guidance to add a user-owned model or contact an admin |
| Backup import contains personal model configuration | Restore configuration metadata without keys; the user must re-enter keys; system models and admin grants are unaffected |
| Admin console attempts to access user threads or user-owned model keys | No entry is provided; the API denies access by permission and does not leak content |
| Delete account | Re-authenticate and enter confirmation; remove threads, nodes, personal model configurations, that user's admin grant relationships, and login sessions; this cannot be recovered |
| Thread reaches 1,000 nodes | Do not apply a fixed product-level count block; allow creating, browsing, exporting, and deleting; if deployment capacity is insufficient, state that clearly and never silently discard data |

---

## 12. Non-Functional Requirements

| Category | Product requirement |
|---|---|
| Privacy | Cloud data is isolated by account; before a model call, clearly show the selected model and context outbound scope; all keys are used only server-side and do not enter exports or normal logs; no third-party advertising or behavioral tracking |
| Account security | All protected pages and APIs require a valid login session; passwords are not stored in plaintext; sensitive actions require re-authentication; admin and normal user permissions are isolated; login sessions can be invalidated |
| Model governance | System models, admin-granted models, and user-owned models have clear sources; grants apply per user and can be revoked; each node records the actual model; model changes do not break historical records |
| Persistence | Completed data is automatically saved server-side; it can be recovered after refresh, page close, or device change; abnormal interruption does not leave half a parent-child relationship |
| Availability | An exception in a single task or client does not damage saved data; generation tasks can continue to be viewed from other devices and retried in place after failure |
| Portability | Account data JSON can be fully backed up and restored; Markdown is readable in common editors; exported content preserves source structure |
| Scale | With 1,000 nodes in a single thread, canvas zoom/pan, selection, outline navigation, and context preview remain usable |
| Feedback latency | A node and generating status appear immediately after submission; in-page interactions provide immediate feedback; server writes and long-running tasks show clear status and can be retried on failure |
| Compatibility | Latest two major versions of desktop Chrome, Safari, and Edge; minimum recommended viewport 1280x720 |
| Usability | Core operations support keyboard use; focus is visible; status is not conveyed by color alone; system reduced-motion preferences are supported |
| Language | UI and export templates use Simplified Chinese; user content and model answers retain their original language |
| Branding | Browser tabs and bookmarks show a Branch Chat icon consistent with the branching-conversation theme; production deployments serve it from local static assets without relying on third-party CDNs |
| Recoverability | Stop, failure, page close, or device switch does not damage the confirmed graph structure or saved conversation content |

---

## 13. Acceptance Criteria

| ID | Given | When | Then |
|---|---|---|---|
| AC-01 | An empty new thread exists and an available model is selected | Select a model and submit the first question | A root node is created, the selected model is recorded, and generation starts; no invisible placeholder root exists |
| AC-02 | Node A has a sibling branch B | Continue asking from A | The request context contains only A's ancestors and A itself, with no text from B |
| AC-03 | A node in the current thread is generating | Attempt to submit from another node in the same thread | Submission is disabled and explains that the current thread is generating; nodes can still be viewed and switched |
| AC-04 | Generation is in progress | Switch to another node or thread and return | Generation is not interrupted, and the latest progress appears on return |
| AC-05 | Generation is in progress | Click stop, then retry successfully | After stopping, partial content is retained and the node cannot be a parent; retry completes within the original node without creating a new node |
| AC-06 | A node is completed | Modify its title | The title updates while the original question and answer remain unchanged; the UI has no edit-Q&A or regenerate entry |
| AC-07 | Two independent completed branches share ancestor R | Merge and submit | R appears once; the two sources are grouped separately in the same order as the panel; the answer is not written back to sources |
| AC-08 | The merge panel has two sources | Adjust source order | Context preview order, node numbering, and budget update together; the model receives the new order after submission |
| AC-09 | Both A and A's descendant B are selected | Start a merge | Both remain selected and are marked as containing each other, with a notice that context will not be expanded twice; the system does not remove either, and the user decides whether to keep or remove them |
| AC-10 | Seven or more completed nodes are selected | Attempt to merge | All sources remain selected, with no source-count limit notice or block; submission is blocked only when context budget is exceeded |
| AC-11 | A merge node with the same ordered sources and question already exists | Start the same merge again | "Open existing node" and "Create new anyway" are offered side by side for the user to choose; the system does not automatically open or overwrite |
| AC-12 | A completed merge node is used as a source again | Create an outer merge | The outer context preserves the original merge node's source grouping and order instead of flattening it into ordinary history |
| AC-13 | Context reaches 75% of available input budget | Open the pre-submit preview | A yellow warning appears; at 90% a red warning appears; above 100% submission is blocked with suggestions |
| AC-14 | User opens context preview | View the content | Common context, each source context, and unsent sibling branches are distinguishable and match the actual request |
| AC-15 | Any non-leaf node | Delete it | The number and scope of descendants to be deleted are explicitly shown; after user confirmation the whole subtree is deleted, and the system must not disable deletion merely because children exist |
| AC-16 | A completed merge node is selected | Export current context | Markdown preserves common context, source grouping, order, numbering, and the sibling-branch appendix |
| AC-17 | A node containing branches and merges is selected | Export subtree | Each node in scope appears once; branches are sectioned; in-scope sources use numbered references; out-of-scope sources are labeled external sources without repeating full text |
| AC-18 | Current context and an available model are selected for a summary | Confirm the call and finish | Output has the fixed five parts; conclusions include `[n]` numbers consistent with exported material; only the provided conversation is used; the result is not automatically written to the canvas |
| AC-19 | Export account data JSON | Inspect the file | It contains all threads, nodes, relationships, source order, model records, settings, and personal model configuration metadata for the current account; it contains no model keys, admin grant relationships, or login credentials |
| AC-20 | Import JSON with broken references or cycles | Execute import | Reject the entire import and show errors; existing account data remains unchanged |
| AC-21 | Import a valid backup | Confirm replacement | Completely restore all threads, nodes, relationships, titles, statuses, usage, and personal model configuration metadata for the current account; personal model keys must be re-entered; system models and admin grants remain unchanged |
| AC-22 | A thread has 60 nodes | Open the application | The outline is accessible from the top and a non-blocking prompt recommends it; clicking an outline node returns the canvas to that node |
| AC-23 | A server-side generation task terminates abnormally | Reopen the thread | The node is marked interrupted, partial answer is retained, and in-place retry is available |
| AC-24 | User views model settings and privacy notice | Read the notice | It clearly states that data is stored in the cloud and isolated by account, context is sent to the model service selected for the node during generation, credential sources for system/granted and user-owned models, and that the current version provides no end-to-end encryption |
| AC-25 | A new user visits the application | Register and sign in | A thread cannot be created or generated until email is verified; after verification the user enters the personal workspace; password reset works through forgot-password flow |
| AC-26 | Accounts A and B each have threads | A signs in and accesses B's thread identifier or API | B's data cannot be read or modified, and none of its content is leaked |
| AC-27 | The same account is signed in on two devices | Create or complete a task on device A, then refresh or refocus device B | Device B sees consistent threads, nodes, and latest generation status |
| AC-28 | Two devices of the same account modify the same object | Device B submits a modification using stale state | The stale write is rejected with a refresh prompt instead of silently overwriting device A's change |
| AC-29 | User decides to delete the account | Re-authenticate and confirm deletion | The account cannot sign in immediately; threads, nodes, personal model configurations, that user's admin grants, and login sessions are removed; system models and other users are unaffected |
| AC-30 | Saved keys exist for system, admin-granted, or user-owned models | Inspect browser responses, admin console, export files, and normal runtime logs | None contain plaintext keys; the UI shows only masks; administrators cannot view user-owned model keys |
| AC-31 | Browser is closed during generation | Reopen or sign in on another device | The server-side task continues to completion; the user sees the completed result without interruption caused by closing the page |
| AC-32 | Client is offline | Attempt to create, modify, or delete data | The operation is blocked and offline status is shown without pretending success; page drafts are retained until reconnection |
| AC-33 | Admin creates a model and grants it only to User A | User A and User B sign in separately | The model appears and is selectable in A's available-model list; B cannot see or call it |
| AC-34 | User adds a user-owned model and saves a key | The user and an administrator view it separately | The user sees only a mask and can select it; the admin console does not show the key; other users cannot see it |
| AC-35 | A thread already has a parent node | Create child nodes using a system model, an admin-granted model, and a user-owned model in sequence | Each node records its actual model and source; context budget is calculated for the selected model; the parent node's model record is unchanged |
| AC-36 | Admin revokes User A's model grant | A views historical nodes and attempts to create a new node | Historical nodes remain readable and exportable; the model no longer appears in the new-node selector; in-flight calls complete with their starting configuration |
| AC-37 | Admin disables a model | User attempts to create a new node or retry an unfinished node referencing that model | The model cannot be selected for new nodes; retrying an unfinished node requires selecting a currently available model |
| AC-38 | User has no available models | Open a thread and attempt to submit | The user can browse, organize, import, and export data, while generation actions are disabled; generation resumes after adding a user-owned model or receiving a grant |
| AC-39 | Admin signs in to the admin console | Attempt to view user conversation content or user-owned model keys | The console provides no entry, the API denies access, and no content is leaked |
| AC-40 | Two completed branches exist | Change the model in the merge panel to one different from the source nodes and submit | The merge node records the selected model; source node model records remain unchanged; budget is calculated for the merge node's selected model |
| AC-41 | A thread has multiple nodes and the user selects one | Drag the node to change position, drag handles to resize, refresh the page, and add a new node | The node keeps its new position and size and edges update with position; size changes show or truncate title, question, answer summary, and token information according to actual available space without hiding content that still has room; layout is restored from the current browser after refresh; adding a new node does not reset existing layout |
| AC-42 | A signed-in user | Click "Log out" in the account menu or on the unverified-account page | The current session is invalidated immediately, and the page settles on the login screen without returning to the workspace, repeating protected API requests, or flickering repeatedly |
| AC-43 | The canvas contains both completed and unfinished nodes | Right-click a completed node and choose "Add child node", then right-click an unfinished node to inspect its menu; also choose "View details", click outside, and press Escape | The completed node opens the continue-question input; "Add child node" is disabled for the unfinished node with a reason; the menu can open the node inspector and close on outside click or Escape |
| AC-44 | The canvas contains multiple edges | Drag both connection handles of an edge so they switch to different node sides and positions along those sides, then move and resize the related nodes and refresh the page | Both edge endpoints switch to the new sides and positions in real time and reroute according to the connection sides; after moving or resizing nodes, the edge still follows the saved sides and relative positions; after refresh, the connection sides and positions are restored from the current browser; server thread data, exports, and account backups remain unchanged |
| AC-45 | The canvas contains existing nodes and the parent node was manually moved or resized | Right-click the completed parent node and add a child node | The new child node appears near the right side of its parent and is vertically aligned with the parent without overlapping existing nodes; existing nodes keep their positions and sizes; the parent-child edge is visible without a long manual drag |
| AC-46 | A node answer contains Markdown syntax such as headings, bold text, lists, and code blocks | View the node card on the canvas and resize the node | The card renders read-only Markdown without showing raw Markdown markers, and dangerous HTML or scripts do not execute; content is truncated to the available height when space is insufficient and reveals more rendered content when the node is enlarged |
| AC-47 | The application has been built for production and deployed | Open the login page and workspace in a browser, inspect the tab icon, and request the icon asset directly | The browser tab shows the Branch Chat branching-node icon; the icon is served locally by the deployed site and returns successfully without relying on an external CDN; signed-out and signed-in pages show the same icon |
| AC-48 | A thread canvas already has root node A and the user has an available model | Create root node B through the toolbar's "Add root node" action, continue separately from A and B, delete A, refresh the page, and export or back up and re-import | B appears alongside A with no edge between them, and B's context excludes A and A's branches; deleting A does not affect B; multiple roots and their descendant branches remain intact after refresh, export, and account backup restore |
| AC-49 | The outline contains a node with child nodes and deeper descendants | Click the node's collapse button, then click its expand button | Collapsing hides only that node's descendants while other root nodes and branches remain visible; expanding restores the descendants; nodes are expanded by default, and the button state and accessible name update with the expanded state |
| AC-50 | The canvas contains nodes and edges, and the user has panned or zoomed the viewport | Export the current viewport as SVG and PDF separately | Both files open successfully, and nodes, edges, text, and content remain vector rather than bitmap; only visible portions are included and clipped at the viewport edges; positions, sizes, connection sides, ratios, and content visibility match export time; selection and layout remain unchanged before and after export, and server data is unchanged |

---

## 14. Release Slices

The following slices are divided by user-verifiable capabilities and do not constrain engineering implementation order:

| Slice | User capabilities delivered | Exit criteria |
|---|---|---|
| S1 Accounts, models, and single chain | Registration and login, personal workspace, system/granted/user-owned models, admin grant console, first question, continue question, branching from any node | AC-01 to AC-06, AC-25 to AC-26, and AC-33 to AC-39 pass |
| S2 Explicit merges | Multi-select, source ordering, common-context preview, independent merge model selection, merge question, nested merges | AC-07 to AC-12 and AC-40 pass |
| S3 Context and retention | Context preview, budget warnings, Markdown, subtrees, summaries, account backup and restore | AC-13 to AC-21 pass |
| S4 Cloud reliability and integrity | Outline, current-viewport vector export, cross-device sync, concurrent conflicts, server-side generation, account security, privacy notices, and boundary handling | AC-22 to AC-24, AC-27 to AC-32, AC-41, and AC-43 to AC-50 pass |

---

## 15. Open Questions

The following questions do not block the main requirements of this version but must be confirmed before engineering discussion:

1. **Quotas and billing responsibility for system/admin models**: This version supports system models, admin-granted models, and user-owned models, but does not define cost responsibility, limits, or billing for system and admin-granted models; this must be confirmed before engineering.
2. **Email sending capability**: Email verification and password recovery depend on the deployment environment's email service. Confirm whether SMTP or an email provider is available; if not, whether the deployment administrator may manually complete verification.
3. **Sign-in methods**: This version supports only email and password. Should third-party OAuth or enterprise SSO be added to the first version? The current recommendation is to defer to a later version.
4. **Team and collaboration boundaries**: This version gives each account a personal workspace and does not support sharing or multi-user collaboration. If the primary goal of cloud deployment includes team sharing, the current release scope must be redefined.
5. **Cost estimate source**: This version supports manually entering prices by users or administrators. Should a built-in model price table be provided? Built-in pricing introduces ongoing maintenance and stale-price problems, so the recommendation is not to include it in the current version.
6. **Whether summaries are written back to the canvas**: This version defines summaries as export helpers that do not create nodes. If users need to continue asking about a summary, a "summary node" can be designed as a separate capability later.

---

## 16. Candidate Features for Later Versions

The following capabilities are not part of the current version but should remain possible as data structures and navigation evolve:

- Global search and locating nodes by body text
- Collapsing subtrees and temporarily focusing on a branch
- Summary nodes and manual context compression
- Canvas minimap and cross-device synchronization of custom layouts
- Automatic model routing, model quotas, and billing
- Dual-chain comparison mode and branch diff views
- Cross-thread references and merges
- Node tags, favorites, and learning maps
- Summary nodes or "write summary back to canvas"
- Team spaces, real-time multi-user collaboration, comments, permissions, and shared read-only links
- Real-time push, offline editing, OAuth/SSO, operations admin consoles beyond model configuration and grants, and detailed audit logs
- Mobile and tablet adaptation
