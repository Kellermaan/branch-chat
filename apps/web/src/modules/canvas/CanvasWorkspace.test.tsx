import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeView } from '@branch-chat/shared';
import { CanvasWorkspace, type CanvasWorkspaceProps } from './CanvasWorkspace';
import { canvasConnectionStorageKey, canvasLayoutStorageKey } from './canvas-layout';

const triggerDownloadMock = vi.hoisted(() => vi.fn());

vi.mock('../../lib/api', () => ({
  triggerDownload: triggerDownloadMock
}));

const modelSnapshot = {
  modelId: '00000000-0000-4000-8000-000000000001',
  source: 'system' as const,
  name: 'System Pro',
  providerModel: 'system-pro',
  contextWindow: 128000,
  maxOutput: 8192,
  inputPricePer1M: null,
  outputPricePer1M: null
};

function node(id: string, overrides: Partial<NodeView> = {}): NodeView {
  return {
    id,
    threadId: '00000000-0000-4000-8000-000000000101',
    parentId: null,
    kind: 'message',
    title: id,
    question: `Question ${id}`,
    answer: `Answer ${id}`,
    status: 'completed',
    modelSnapshot,
    promptTokens: null,
    completionTokens: null,
    tokensEstimated: false,
    costEstimate: null,
    errorMessage: null,
    version: 1,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    startedAt: null,
    completedAt: null,
    sources: [],
    ...overrides
  };
}

function renderCanvas(overrides: Partial<CanvasWorkspaceProps> = {}) {
  const root = node('root', { createdAt: '2026-12-16T00:00:01.000Z' });
  const branchA = node('branch-a', {
    parentId: 'root',
    createdAt: '2026-12-16T00:00:02.000Z'
  });
  const branchB = node('branch-b', {
    parentId: 'root',
    createdAt: '2026-12-16T00:00:03.000Z'
  });
  const props: CanvasWorkspaceProps = {
    nodes: [root, branchA, branchB],
    selectedIds: ['branch-a'],
    generating: false,
    onSelectionChange: vi.fn(),
    onOpenInspector: vi.fn(),
    onContinueSelected: vi.fn(),
    onOpenMerge: vi.fn(),
    onClearSelection: vi.fn(),
    onSwitchToOutline: vi.fn(),
    ...overrides
  };
  const result = render(<CanvasWorkspace {...props} />);
  return { ...result, props, root, branchA, branchB };
}

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function mockNodeRect(
  element: Element,
  rect: { left?: number; top: number; width?: number; height: number }
) {
  const left = rect.left ?? 0;
  const width = rect.width ?? 0;
  const fullRect = {
    x: left,
    y: rect.top,
    top: rect.top,
    left,
    right: left + width,
    bottom: rect.top + rect.height,
    width,
    height: rect.height,
    toJSON: () => ({})
  } as DOMRect;
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(fullRect);
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  window.localStorage.clear();
  triggerDownloadMock.mockReset();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CanvasWorkspace', () => {
  it('renders selected, ancestor, and dimmed node states', async () => {
    renderCanvas();

    expect(await screen.findByText('branch-a')).toBeInTheDocument();
    expect(document.querySelector('[data-node-id="branch-a"]')).toHaveAttribute('data-visual-state', 'selected');
    expect(document.querySelector('[data-node-id="root"]')).toHaveAttribute('data-visual-state', 'ancestor');
    expect(document.querySelector('[data-node-id="branch-b"]')).toHaveAttribute('data-visual-state', 'dimmed');
  });

  it('enables node dragging and exposes resize handles only for the selected node', async () => {
    renderCanvas();

    await screen.findByText('branch-a');
    const selectedNode = document.querySelector('.react-flow__node[data-id="branch-a"]');
    const unselectedNode = document.querySelector('.react-flow__node[data-id="branch-b"]');

    expect(selectedNode).toHaveClass('draggable');
    expect(selectedNode?.querySelector('.canvas-node-resize-handle')).toBeInTheDocument();
    expect(selectedNode?.querySelectorAll('.canvas-node-resize-handle')).toHaveLength(4);
    expect(unselectedNode?.querySelector('.canvas-node-resize-handle')).toBeNull();
  });

  it('restores a saved node size and reveals more content when the node is expanded', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify({
        'branch-a': { x: 420, y: 240, width: 380, height: 250 }
      })
    );

    renderCanvas();

    await screen.findByText('branch-a');
    const node = document.querySelector('[data-node-id="branch-a"]');
    expect(node).toHaveAttribute('data-content-density', 'detailed');
    expect(node).toHaveClass('canvas-node-density-detailed');
    expect(screen.getByText('Answer branch-a')).toBeInTheDocument();
    expect(node?.closest('.react-flow__node')).toHaveStyle({ width: '380px', height: '250px' });
  });

  it('keeps the answer visible when a resized node still has available space', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify({
        'branch-a': { x: 420, y: 240, width: 238, height: 140 }
      })
    );

    renderCanvas();

    await screen.findByText('branch-a');
    const node = document.querySelector('[data-node-id="branch-a"]');
    expect(node).toHaveAttribute('data-content-density', 'standard');
    expect(screen.getByText('Answer branch-a')).toBeInTheDocument();
  });

  it('renders sanitized markdown answers inside resized node cards', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify({
        'branch-a': { x: 420, y: 240, width: 380, height: 250 }
      })
    );
    const markdownNode = node('branch-a', {
      parentId: 'root',
      answer: [
        '## Result',
        '',
        '**Bold** text with [safe](https://example.com) and [blocked](javascript:alert(1)).',
        '',
        '- First item',
        '- Second item',
        '',
        '```ts',
        'const value = 1;',
        '```',
        '',
        '<script>window.__canvasXss = true</script>',
        '<img src="x" onerror="window.__canvasXss = true" />'
      ].join('\n')
    });

    renderCanvas({ nodes: [node('root'), markdownNode], selectedIds: ['branch-a'] });

    const heading = await screen.findByRole('heading', { name: 'Result' });
    const card = heading.closest('.canvas-node') as HTMLElement;
    expect(card).toHaveAttribute('data-content-density', 'detailed');
    expect(within(card).getByText('Bold').tagName).toBe('STRONG');
    expect(within(card).getByText('First item').tagName).toBe('LI');
    expect(card.querySelector('pre code')).toHaveTextContent('const value = 1;');
    expect(card.textContent).not.toContain('## Result');
    expect(card.textContent).not.toContain('**Bold**');
    expect(within(card).getByText('safe').closest('a')).toHaveAttribute(
      'href',
      'https://example.com'
    );
    expect(within(card).getByText('blocked').closest('a')?.getAttribute('href') ?? '').not.toMatch(
      /^javascript:/i
    );
    expect(card.querySelector('script')).toBeNull();
    expect(card.querySelector('[onerror]')).toBeNull();
    expect((window as unknown as { __canvasXss?: boolean }).__canvasXss).toBeUndefined();
  });

  it('renders an independent source and target connection handle for each edge', async () => {
    renderCanvas();

    await screen.findByText('branch-a');
    const rootNode = document.querySelector('.react-flow__node[data-id="root"]');
    const branchANode = document.querySelector('.react-flow__node[data-id="branch-a"]');
    const branchBNode = document.querySelector('.react-flow__node[data-id="branch-b"]');

    expect(rootNode?.querySelectorAll('.canvas-node-handle.source')).toHaveLength(2);
    expect(rootNode?.querySelectorAll('.canvas-node-handle.target')).toHaveLength(0);
    expect(branchANode?.querySelectorAll('.canvas-node-handle.target')).toHaveLength(1);
    expect(branchANode?.querySelectorAll('.canvas-node-handle.source')).toHaveLength(0);
    expect(branchBNode?.querySelectorAll('.canvas-node-handle.target')).toHaveLength(1);
    expect(
      rootNode?.querySelector('.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]')
    ).toHaveAttribute('data-handlepos', 'right');
    expect(
      branchANode?.querySelector('.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]')
    ).toHaveAttribute('data-handlepos', 'left');
    expect(screen.getByLabelText('调整到「branch-a」的连线起点')).toBeInTheDocument();
    expect(screen.getByLabelText('调整到「branch-b」的连线起点')).toBeInTheDocument();
  });

  it('drags both edge endpoints, reroutes immediately, and saves the layout on mouse up', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    const onSelectionChange = vi.fn();
    renderCanvas({ onSelectionChange });

    await screen.findByText('branch-a');
    const rootNode = document.querySelector('.react-flow__node[data-id="root"]') as HTMLElement;
    const branchANode = document.querySelector(
      '.react-flow__node[data-id="branch-a"]'
    ) as HTMLElement;
    const sourceHandle = rootNode.querySelector(
      '.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]'
    ) as HTMLElement;
    const targetHandle = branchANode.querySelector(
      '.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]'
    ) as HTMLElement;
    const initialRootTransform = rootNode.style.transform;
    const initialBranchTransform = branchANode.style.transform;
    const initialPath = document
      .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
      ?.getAttribute('d');

    expect(sourceHandle).toBeInTheDocument();
    expect(targetHandle).toBeInTheDocument();
    expect(sourceHandle).toHaveClass('nodrag', 'nopan');
    expect(targetHandle).toHaveClass('nodrag', 'nopan');
    expect(initialPath).toBeTruthy();

    mockNodeRect(rootNode, { left: 0, top: 100, width: 200, height: 200 });
    fireEvent.mouseDown(sourceHandle, { button: 0, clientX: 200, clientY: 150 });
    fireEvent.mouseMove(window, { clientX: 200, clientY: 250 });

    expect(sourceHandle).toHaveStyle({ top: '75%' });
    const sourceMovedPath = document
      .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
      ?.getAttribute('d');
    expect(sourceMovedPath).not.toBe(initialPath);
    fireEvent.mouseUp(window, { clientY: 250 });

    mockNodeRect(branchANode, { left: 300, top: 400, width: 200, height: 100 });
    const beforeTargetPath = document
      .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
      ?.getAttribute('d');
    fireEvent.mouseDown(targetHandle, { button: 0, clientX: 300, clientY: 450 });
    fireEvent.mouseMove(window, { clientX: 300, clientY: 425 });
    expect(targetHandle).toHaveStyle({ top: '25%' });
    expect(
      document
        .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
        ?.getAttribute('d')
    ).not.toBe(beforeTargetPath);
    fireEvent.mouseUp(window, { clientY: 425 });

    expect(JSON.parse(window.localStorage.getItem(canvasConnectionStorageKey(threadId)) ?? '{}')).toEqual(
      expect.objectContaining({
        'parent:root->branch-a': {
          sourceSide: 'right',
          sourceRatio: 0.75,
          targetSide: 'left',
          targetRatio: 0.25
        }
      })
    );
    expect(rootNode.style.transform).toBe(initialRootTransform);
    expect(branchANode.style.transform).toBe(initialBranchTransform);
    expect(rootNode).not.toHaveClass('dragging');
    expect(branchANode).not.toHaveClass('dragging');
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('switches a connection handle to another node side while dragging', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    const onSelectionChange = vi.fn();
    renderCanvas({ onSelectionChange });

    await screen.findByText('branch-a');
    const rootNode = document.querySelector('.react-flow__node[data-id="root"]') as HTMLElement;
    const branchANode = document.querySelector(
      '.react-flow__node[data-id="branch-a"]'
    ) as HTMLElement;
    const sourceHandle = rootNode.querySelector(
      '.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]'
    ) as HTMLElement;
    const targetHandle = branchANode.querySelector(
      '.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]'
    ) as HTMLElement;
    const initialRootTransform = rootNode.style.transform;
    const initialBranchTransform = branchANode.style.transform;
    const initialPath = document
      .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
      ?.getAttribute('d');

    mockNodeRect(rootNode, { left: 100, top: 100, width: 200, height: 100 });
    fireEvent.mouseDown(sourceHandle, { button: 0, clientX: 300, clientY: 150 });
    fireEvent.mouseMove(window, { clientX: 200, clientY: 100 });

    expect(sourceHandle).toHaveAttribute('data-handlepos', 'top');
    expect(sourceHandle).toHaveStyle({ left: '50%' });
    expect(
      document
        .querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
        ?.getAttribute('d')
    ).not.toBe(initialPath);
    fireEvent.mouseUp(window, { clientX: 200, clientY: 100 });

    mockNodeRect(branchANode, { left: 400, top: 300, width: 200, height: 100 });
    fireEvent.mouseDown(targetHandle, { button: 0, clientX: 400, clientY: 350 });
    fireEvent.mouseMove(window, { clientX: 500, clientY: 400 });

    expect(targetHandle).toHaveAttribute('data-handlepos', 'bottom');
    expect(targetHandle).toHaveStyle({ left: '50%' });
    fireEvent.mouseUp(window, { clientX: 500, clientY: 400 });

    expect(JSON.parse(window.localStorage.getItem(canvasConnectionStorageKey(threadId)) ?? '{}')).toEqual(
      expect.objectContaining({
        'parent:root->branch-a': {
          sourceSide: 'top',
          sourceRatio: 0.5,
          targetSide: 'bottom',
          targetRatio: 0.5
        }
      })
    );
    expect(rootNode.style.transform).toBe(initialRootTransform);
    expect(branchANode.style.transform).toBe(initialBranchTransform);
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('restores saved connection sides after remount and keeps them on a moved resized node', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify({
        root: { x: 300, y: 200, width: 420, height: 300 }
      })
    );
    window.localStorage.setItem(
      canvasConnectionStorageKey(threadId),
      JSON.stringify({
        'parent:root->branch-a': {
          sourceSide: 'top',
          sourceRatio: 0.75,
          targetSide: 'bottom',
          targetRatio: 0.25
        }
      })
    );

    const firstRender = renderCanvas();
    await screen.findByText('branch-a');
    const rootNode = document.querySelector('.react-flow__node[data-id="root"]');
    const branchANode = document.querySelector('.react-flow__node[data-id="branch-a"]');
    expect(rootNode).toHaveStyle({
      width: '420px',
      height: '300px',
      transform: 'translate(300px, 200px)'
    });
    const rootSourceHandle = rootNode?.querySelector(
      '.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]'
    );
    const branchTargetHandle = branchANode?.querySelector(
      '.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]'
    );
    expect(rootSourceHandle).toHaveAttribute('data-handlepos', 'top');
    expect(rootSourceHandle).toHaveStyle({ left: '75%' });
    expect(branchTargetHandle).toHaveAttribute('data-handlepos', 'bottom');
    expect(branchTargetHandle).toHaveStyle({ left: '25%' });
    expect(
      document.querySelector('.react-flow__edge[data-id="parent:root->branch-a"] .react-flow__edge-path')
    ).toBeInTheDocument();

    firstRender.unmount();
    renderCanvas();
    await screen.findByText('branch-a');
    const restoredRootHandle = document
      .querySelector('.react-flow__node[data-id="root"]')
      ?.querySelector('.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]');
    const restoredTargetHandle = document
      .querySelector('.react-flow__node[data-id="branch-a"]')
      ?.querySelector('.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]');
    expect(restoredRootHandle).toHaveAttribute('data-handlepos', 'top');
    expect(restoredRootHandle).toHaveStyle({ left: '75%' });
    expect(restoredTargetHandle).toHaveAttribute('data-handlepos', 'bottom');
    expect(restoredTargetHandle).toHaveStyle({ left: '25%' });
  });

  it('maps legacy saved connection ratios to right and left sides', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasConnectionStorageKey(threadId),
      JSON.stringify({
        'parent:root->branch-a': { sourceRatio: 0.75, targetRatio: 0.25 }
      })
    );

    renderCanvas();
    await screen.findByText('branch-a');
    const rootSourceHandle = document
      .querySelector('.react-flow__node[data-id="root"]')
      ?.querySelector('.canvas-node-handle.source[data-handleid="source:parent:root->branch-a"]');
    const branchTargetHandle = document
      .querySelector('.react-flow__node[data-id="branch-a"]')
      ?.querySelector('.canvas-node-handle.target[data-handleid="target:parent:root->branch-a"]');
    expect(rootSourceHandle).toHaveAttribute('data-handlepos', 'right');
    expect(rootSourceHandle).toHaveStyle({ top: '75%' });
    expect(branchTargetHandle).toHaveAttribute('data-handlepos', 'left');
    expect(branchTargetHandle).toHaveStyle({ top: '25%' });
  });

  it('shows recorded token usage at the default node size', async () => {
    const tokenNode = node('branch-a', {
      parentId: 'root',
      promptTokens: 1200,
      completionTokens: 300
    });

    renderCanvas({ nodes: [node('root'), tokenNode], selectedIds: ['branch-a'] });

    expect(await screen.findByText('1,500 tokens')).toBeInTheDocument();
  });

  it('opens a node context menu and continues from a completed node', async () => {
    const onContinueSelected = vi.fn();
    const onSelectionChange = vi.fn();
    renderCanvas({ onContinueSelected, onSelectionChange });

    await screen.findByText('branch-a');
    const flowNode = document.querySelector('.react-flow__node[data-id="branch-a"]');
    expect(flowNode).not.toBeNull();
    fireEvent.contextMenu(flowNode!, { clientX: 120, clientY: 80 });

    expect(await screen.findByRole('menu', { name: 'branch-a 节点操作' })).toBeInTheDocument();
    expect(onSelectionChange).toHaveBeenCalledWith(['branch-a']);
    await userEvent.click(screen.getByRole('menuitem', { name: '新增子节点' }));
    expect(onContinueSelected).toHaveBeenCalledWith('branch-a');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('disables adding a child for unfinished nodes and opens details from the menu', async () => {
    const onContinueSelected = vi.fn();
    const onOpenInspector = vi.fn();
    const generatingNode = node('branch-a', {
      parentId: 'root',
      status: 'generating'
    });
    renderCanvas({
      nodes: [node('root'), generatingNode],
      selectedIds: ['branch-a'],
      onContinueSelected,
      onOpenInspector
    });

    await screen.findByText('branch-a');
    fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="branch-a"]')!);

    const addChild = await screen.findByRole('menuitem', { name: '新增子节点' });
    expect(addChild).toBeDisabled();
    expect(screen.getByText('仅已完成节点可以新增子节点')).toBeInTheDocument();
    await userEvent.click(addChild);
    expect(onContinueSelected).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('menuitem', { name: '查看详情' }));
    expect(onOpenInspector).toHaveBeenCalledWith('branch-a');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes the node context menu with Escape, an outside click, or a pane click', async () => {
    renderCanvas();

    await screen.findByText('branch-a');
    const flowNode = document.querySelector('.react-flow__node[data-id="branch-a"]')!;

    fireEvent.contextMenu(flowNode);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.contextMenu(flowNode);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.contextMenu(flowNode);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    fireEvent.click(document.querySelector('.react-flow__pane')!);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps saved manual positions and sizes when a new merge node is added', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    window.localStorage.setItem(
      canvasLayoutStorageKey(threadId),
      JSON.stringify({
        root: { x: 0, y: 0, width: 238, height: 118 },
        'branch-a': { x: 420, y: 240, width: 380, height: 250 },
        'branch-b': { x: 0, y: 160, width: 238, height: 118 }
      })
    );
    const { props, rerender } = renderCanvas();
    await screen.findByText('branch-a');

    const merge = node('merge', {
      kind: 'merge',
      title: 'Merge branch',
      sources: [
        { nodeId: 'branch-a', title: 'branch-a', position: 1, status: 'completed' },
        { nodeId: 'branch-b', title: 'branch-b', position: 2, status: 'completed' }
      ]
    });
    rerender(<CanvasWorkspace {...props} nodes={[...props.nodes, merge]} />);

    await screen.findByText('Merge branch');
    const branchNode = document.querySelector('.react-flow__node[data-id="branch-a"]');
    expect(branchNode).toHaveStyle({
      width: '380px',
      height: '250px',
      transform: 'translate(420px, 240px)'
    });
  });

  it('offers merge only when two completed nodes are selected', async () => {
    const onOpenMerge = vi.fn();
    const onClearSelection = vi.fn();
    renderCanvas({
      selectedIds: ['branch-a', 'branch-b'],
      onOpenMerge,
      onClearSelection
    });

    expect(await screen.findByText('已选 2 个节点')).toBeInTheDocument();
    expect(screen.getByText('有效来源 2 个')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /合并提问/ }));
    expect(onOpenMerge).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /清空选择/ }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it('disables merge when fewer than two selected nodes are completed', async () => {
    const generatingNode = node('generating', { status: 'generating' });
    renderCanvas({ nodes: [node('root'), generatingNode], selectedIds: ['root', 'generating'] });

    const mergeButton = await screen.findByRole('button', { name: /合并提问/ });
    expect(mergeButton).toBeDisabled();
    expect(screen.getByText('有效来源 1 个')).toBeInTheDocument();
    expect(screen.getByText('至少需要 2 个已完成节点作为合并来源。')).toBeInTheDocument();
  });

  it('suggests the outline at 50 nodes and opens it on demand', async () => {
    const onSwitchToOutline = vi.fn();
    const nodes = Array.from({ length: 50 }, (_, index) => node(`node-${index}`));
    renderCanvas({ nodes, selectedIds: [], onSwitchToOutline });

    expect(await screen.findByText('节点较多（50 个），建议使用大纲浏览。')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '打开大纲' }));
    expect(onSwitchToOutline).toHaveBeenCalledTimes(1);
  });

  it('uses Enter to continue a single completed node but ignores editable targets', async () => {
    const onContinueSelected = vi.fn();
    render(
      <>
        <CanvasWorkspace
          nodes={[node('root')]}
          selectedIds={['root']}
          generating={false}
          onSelectionChange={vi.fn()}
          onOpenInspector={vi.fn()}
          onContinueSelected={onContinueSelected}
          onOpenMerge={vi.fn()}
          onClearSelection={vi.fn()}
          onSwitchToOutline={vi.fn()}
        />
        <input aria-label="composer" />
      </>
    );

    await screen.findByText('root');
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onContinueSelected).toHaveBeenCalledWith('root');

    fireEvent.keyDown(screen.getByLabelText('composer'), { key: 'Enter' });
    expect(onContinueSelected).toHaveBeenCalledTimes(1);
  });

  it('disables current-view vector export when the canvas has no nodes', () => {
    renderCanvas({ nodes: [], selectedIds: [] });

    expect(screen.getByRole('button', { name: '导出当前视野为 SVG 矢量图' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '导出当前视野为 PDF 矢量文档' })).toBeDisabled();
  });

  it('downloads the current viewport as SVG and PDF without changing selection or layout', async () => {
    const threadId = '00000000-0000-4000-8000-000000000101';
    const onSelectionChange = vi.fn();
    renderCanvas({ threadTitle: 'Branch & Chat', onSelectionChange });

    await screen.findByText('branch-a');
    const workspace = document.querySelector('.canvas-workspace') as HTMLElement;
    mockNodeRect(workspace, { left: 0, top: 0, width: 800, height: 500 });
    const beforeTransforms = Array.from(document.querySelectorAll('.react-flow__node')).map(
      (element) => (element as HTMLElement).style.transform
    );

    await userEvent.click(screen.getByRole('button', { name: '导出当前视野为 SVG 矢量图' }));
    await waitFor(() => expect(triggerDownloadMock).toHaveBeenCalledTimes(1));
    const [svgName, svgContent, svgMime] = triggerDownloadMock.mock.calls[0] as [
      string,
      string,
      string
    ];
    expect(svgName).toMatch(/^Branch & Chat-当前视野-\d{4}-\d{2}-\d{2}\.svg$/);
    expect(svgContent).toContain('<svg');
    expect(svgContent).toContain('clipPath id="canvas-viewport-clip"');
    expect(svgMime).toBe('image/svg+xml; charset=utf-8');

    await userEvent.click(screen.getByRole('button', { name: '导出当前视野为 PDF 矢量文档' }));
    await waitFor(() => expect(triggerDownloadMock).toHaveBeenCalledTimes(2));
    const [pdfName, pdfContent, pdfMime] = triggerDownloadMock.mock.calls[1] as [
      string,
      string,
      string
    ];
    expect(pdfName).toMatch(/^Branch & Chat-当前视野-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(pdfContent.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfMime).toBe('application/pdf');

    const afterTransforms = Array.from(document.querySelectorAll('.react-flow__node')).map(
      (element) => (element as HTMLElement).style.transform
    );
    expect(afterTransforms).toEqual(beforeTransforms);
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(canvasLayoutStorageKey(threadId))).toBeNull();
    expect(window.localStorage.getItem(canvasConnectionStorageKey(threadId))).toBeNull();
  });

});
