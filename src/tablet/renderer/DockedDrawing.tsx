import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TabletSurface, type SurfaceHandle } from './TabletSurface';
import { TabletPage, aspectOf } from './tabletPage';
import { backdropReady } from './tabletBackdrop';
import { parsePaper, type Paper } from './tabletPaper';
import { watchDisplayContact } from './nativeButtonsFeed';
import { snapshotDrawing, denseDrawing, pngDrawingSvg, svgDrawing } from './drawingSnapshot';
import { exportDrawingAssets } from '../../ink/drawing-export.js';
import { flushInkMutations } from '../../ink/ink-mutations.js';
import type { Rect } from '@notemind/core';

const PANE = '.graphics-pane:not(.floating-graphics)';
type Target = {tabId: string; assetName: string; inkOnly: boolean};
type Session = {
  pane: HTMLElement;
  occurrence: number;
  overlay: HTMLElement;
  controller: AbortController;
  pointer: number | null;
  pending: PointerEvent[];
  surface: SurfaceHandle | null;
  ready: boolean;
  closed: boolean;
  closing?: Promise<void>;
  saving?: Promise<void>;
  target?: Target;
  page?: TabletPage;
  view?: Rect;
  paper?: Paper;
  saved?: TabletPage['strokes'];
  name?: string;
  imageSize?: {width: number; height: number};
};

const editorAPI = () => window as any;

function drawButton(pane: HTMLElement) {
  let button = pane.querySelector<HTMLButtonElement>(':scope > [data-draw-graphics]');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.dataset.drawGraphics = '';
    button.dataset.editorControl = 'graphics';
    pane.append(button);
  }
  const editing = pane.hasAttribute('data-docked-drawing');
  button.textContent = editing ? 'Done Drawing' : 'Draw Here';
  button.setAttribute('aria-pressed', String(editing));
  return button;
}

function markPane(pane: HTMLElement, drawing: boolean) {
  pane.toggleAttribute('data-docked-drawing', drawing);
  drawButton(pane);
}

function picturePane(target: Element | null) {
  return target?.closest<HTMLElement>(PANE) ?? null;
}

function panesForAsset(editor: HTMLElement, asset: string) {
  return Array.from(editor.querySelectorAll<HTMLElement>(PANE)).filter(pane => pane.dataset.graphicsPane === asset);
}

function reachesSurface(session: Session, target: EventTarget | null) {
  const surface = target instanceof Element && target.closest('[data-docked-surface]');
  return !!surface && session.overlay.contains(surface);
}

function insidePicture(image: HTMLImageElement, event: PointerEvent) {
  const bounds = image.getBoundingClientRect();
  const margin = Math.min(10, bounds.width / 4, bounds.height / 4);
  return event.clientX > bounds.left + margin && event.clientX < bounds.right - margin &&
    event.clientY > bounds.top + margin && event.clientY < bounds.bottom - margin;
}

/** Keep a live sheet only for the docked drawing being worked on. Its image and sidecar belong to the Notepad. */
export function DockedDrawing({colour, width}: {colour: string; width: number}) {
  const active = useRef<Session | null>(null);
  const [mounted, setMounted] = useState<Session | null>(null);
  const [box, setBox] = useState<Rect | null>(null);
  const closing = useRef(new Map<Session, Promise<void>>());
  const editor = document.getElementById('rich')!;

  function report(error: any) {
    if (error?.name === 'AbortError') return;
    const message = error?.message || 'Could not save the docked drawing.';
    document.getElementById('status')!.textContent = message;
    window.dispatchEvent(new CustomEvent('notemind-drawing-error', {detail: message}));
  }

  function save(session: Session): Promise<void> {
    const {page, target, paper, view} = session;
    if (session.saving) return session.saving;
    if (!page || !target || !paper || !view || session.pointer !== null) return Promise.resolve();
    const write = async () => {
      const release = page.retainGeometry();
      try {
        while (session.pointer === null) {
          await flushInkMutations(page);
          const strokes = page.strokes;
          if (session.pointer !== null || strokes === session.saved) return;
          const snapshot = snapshotDrawing({name: session.name!, aspect: page.aspect, strokes, backdrop: page.backdrop, viewport: view, paper});
          const withPaper = !target.inkOnly || !!page.backdrop;
          const name = `assets/docked-${crypto.randomUUID()}.svg`;
          const encode = (svg: string) => {
            const size = session.imageSize;
            return btoa(size?.width && size.height ? svg.replace('<svg ', `<svg width="${size.width}" height="${size.height}" `) : svg);
          };
          let draft;
          if (denseDrawing(snapshot)) {
            const result = await exportDrawingAssets(snapshot, {sidecar: true, crop: true, withPaper, pngPair: true, maxPixels: 4 * 1024 * 1024, maxDimension: 4096, signal: session.controller.signal});
            draft = {name, data: encode(pngDrawingSvg(snapshot, result.png, result.pngDark)), sidecar: result.sidecar, sidecarChunks: result.sidecarChunks};
          } else {
            // The crop keeps the visible cell and its editable preview in the same coordinate system.
            const svg = svgDrawing(snapshot, withPaper) || `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${1000 * view.height / (page.aspect * view.width)}"/>`;
            const sheet = {name: snapshot.name, aspect: snapshot.aspect, strokes, backdrop: page.backdrop, paper};
            if (view.x !== 0 || view.y !== 0 || view.width !== 1 || view.height !== 1) {
              const selected = await exportDrawingAssets(snapshot, {png: false, sidecar: true, crop: true, signal: session.controller.signal});
              draft = {name, data: encode(svg), sidecar: selected.sidecar, sidecarChunks: selected.sidecarChunks};
            } else draft = {name, data: encode(svg), sheet};
          }
          if (session.pointer !== null || session.controller.signal.aborted) return;
          if (page.strokes !== strokes) continue;
          const focused = session.overlay.contains(document.activeElement);
          if (!editorAPI().NoteMindReplaceGraphics(target, draft)) throw Error('The docked drawing could not be updated.');
          session.saved = strokes;
          if (active.current === session) {
            const replacement = panesForAsset(editor, target.assetName)[session.occurrence];
            if (replacement) {
              session.pane = replacement;
              markPane(replacement, true);
              replacement.append(session.overlay);
              if (focused) session.overlay.querySelector<HTMLElement>('[data-docked-surface]')?.focus({preventScroll: true});
            }
          }
        }
      } finally { release(); }
    };
    const promise = write().finally(() => { if (session.saving === promise) session.saving = undefined; });
    session.saving = promise;
    return promise;
  }

  function finish(session: Session) {
    if (session.closing) return session.closing;
    if (active.current === session) active.current = null;
    session.pointer = null;
    const work = (async () => {
      try {
        await session.surface?.flush();
        await save(session);
      } finally {
        session.closed = true;
        session.controller.abort();
        session.overlay.remove();
        if (session.pane.isConnected) markPane(session.pane, false);
        setMounted(current => current === session ? null : current);
        await session.page?.disposeAsync();
      }
    })();
    session.closing = work;
    closing.current.set(session, work);
    void work.catch(report).finally(() => closing.current.delete(session));
    return work;
  }

  function launch(pane: HTMLElement, opening?: PointerEvent) {
    const image = pane.querySelector<HTMLImageElement>(':scope > img[data-asset]');
    if (!image) return;
    const prior = active.current;
    if (prior?.pane === pane) return;
    if (prior) void finish(prior);
    editorAPI().NoteMindPicture?.clear();
    const overlay = document.createElement('span');
    overlay.className = 'docked-drawing-layer';
    overlay.dataset.editorControl = 'docked-drawing';
    const occurrence = panesForAsset(editor, image.dataset.asset!).indexOf(pane);
    const session: Session = {pane, occurrence, overlay, controller: new AbortController(), pointer: opening?.pointerId ?? null,
      pending: opening ? [opening] : [], surface: null, ready: false, closed: false};
    active.current = session;
    markPane(pane, true);
    pane.append(overlay);
    if (opening) try { image.setPointerCapture(opening.pointerId); } catch { /* native side-button contact owns itself */ }
    void (async () => {
      const valid = () => active.current === session && !session.controller.signal.aborted && pane.isConnected;
      const detail = await editorAPI().NoteMindReadGraphics(image, session.controller.signal);
      if (!detail || !valid()) return;
      const saved = detail.sheet;
      const background = saved ? saved.backdrop : detail.url;
      const bitmap = background ? await backdropReady(background) : null;
      if (!valid()) return;
      if (background && !bitmap) throw Error('Could not load the docked picture for drawing.');
      const page = session.page = new TabletPage(saved?.aspect ?? aspectOf(bitmap?.naturalWidth || image.naturalWidth, bitmap?.naturalHeight || image.naturalHeight));
      page.backdrop = background || null;
      if (saved && !await page.loadGeometryAsync(saved.strokes, {valid, signal: session.controller.signal})) return;
      if (!valid()) return;
      page.restoreExtent(saved?.extent);
      session.target = detail.target;
      session.view = {...page.extent};
      session.paper = detail.target.inkOnly || !saved?.paper ? parsePaper({kind: 'blank'}) : parsePaper(saved.paper);
      session.saved = page.strokes;
      session.name = saved?.name || image.alt || 'Drawing';
      session.imageSize = {width: image.naturalWidth, height: image.naturalHeight};
      setBox(null);
      setMounted(session);
    })().catch(error => { if (!session.controller.signal.aborted) {report(error);void finish(session);} });
  }

  useLayoutEffect(() => {
    if (!mounted) return;
    let frame: number | undefined;
    const replay = () => {
      if (mounted.closed || !mounted.overlay.isConnected) return;
      const bounds = mounted.overlay.querySelector('[data-docked-surface]')?.getBoundingClientRect();
      // The sheet measures its host before it applies the measured width and height to the input element.
      if (!mounted.surface || !bounds?.width || !bounds.height) {
        frame = requestAnimationFrame(replay);
        return;
      }
      mounted.ready = true;
      for (const event of mounted.pending.splice(0)) mounted.surface.acceptPointer(event);
    };
    replay();
    return () => {if (frame !== undefined) cancelAnimationFrame(frame);};
  }, [mounted]);

  useEffect(() => {
    const decorate = (node: Node) => {
      if (!(node instanceof HTMLElement)) return;
      if (node.matches(PANE)) drawButton(node);
      for (const pane of node.querySelectorAll<HTMLElement>(PANE)) drawButton(pane);
    };
    decorate(editor);
    const observer = new MutationObserver(records => {
      const session = active.current;
      if (session && (!session.pane.isConnected || editor.hidden)) void finish(session);
      for (const record of records) for (const node of record.addedNodes) decorate(node);
    });
    observer.observe(editor, {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden']});

    const click = (event: MouseEvent) => {
      const button = (event.target as Element)?.closest?.('[data-draw-graphics],[data-edit-graphics]');
      const pane = picturePane(button || null);
      if (!pane) return;
      const session = active.current?.pane === pane ? active.current : null;
      if (button!.hasAttribute('data-edit-graphics')) {
        if (!session) return;
        event.preventDefault();event.stopPropagation();
        void finish(session).then(() => {
          const currentPane = session.target ? panesForAsset(editor, session.target.assetName)[session.occurrence] : pane;
          currentPane?.querySelector<HTMLButtonElement>('[data-edit-graphics]')?.click();
        }, () => {});
        return;
      }
      event.preventDefault();event.stopPropagation();
      if (session) void finish(session);
      else launch(pane);
    };
    const down = (event: PointerEvent) => {
      const node = event.target instanceof Element ? event.target : null;
      const target = node === editor ? document.elementFromPoint(event.clientX, event.clientY) : node;
      const pane = picturePane(target);
      const session = active.current;
      if (session && pane !== session.pane) { void finish(session); }
      const drawing = pane && active.current?.pane === pane ? active.current : null;
      if (target?.closest('button') || !pane || !editor.contains(pane)) return;
      if (drawing?.ready && reachesSurface(drawing, target)) {
        drawing.pointer = event.pointerId;
        if (!reachesSurface(drawing, event.target)) {
          event.preventDefault();event.stopPropagation();
          drawing.surface?.acceptPointer(event);
        }
        return;
      }
      const image = target?.closest<HTMLImageElement>('img[data-asset]');
      if (!image || !insidePicture(image, event) || event.pointerType !== 'pen' || event.button !== 0) return;
      event.preventDefault();event.stopPropagation();
      if (drawing && !drawing.ready) {
        if (drawing.pointer === null) {drawing.pointer=event.pointerId;drawing.pending.push(event);}
      } else if (!drawing) launch(pane, event);
    };
    const moveOrEnd = (event: PointerEvent) => {
      const session = active.current;
      if (!session || session.pointer !== event.pointerId) return;
      const ended = event.type !== 'pointermove';
      if (ended) session.pointer = null;
      if (!session.ready) {
        if (session.pending.length < 4096 || ended) session.pending.push(event);
        event.preventDefault();event.stopPropagation();
      } else {
        // The opening contact can remain captured by the preview until its replacement sheet takes the pointer.
        if (!reachesSurface(session, event.target)) session.surface?.acceptPointer(event);
      }
      if (ended && session.ready) queueMicrotask(() => {void save(session).catch(report);});
    };
    const key = (event: KeyboardEvent) => {
      const session = active.current;
      if (!session || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      const button = drawButton(session.pane);
      void finish(session).then(()=>button.focus({preventScroll: true}),()=>{});
    };
    const flush = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail?.promises) return;
      const session = active.current;
      detail.promises.push((async () => {
        await Promise.all([...closing.current].map(async ([owner, pending]) => {
          await pending;
          if (detail.requireDurable && owner.target) await editorAPI().NoteMindFlushGraphics(owner.target);
        }));
        if (!session) return;
        session.pointer = null;
        await session.surface?.flush();
        await save(session);
        if (detail.requireDurable && session.target) await editorAPI().NoteMindFlushGraphics(session.target);
      })());
    };
    const stopNative = watchDisplayContact(editor, target => {
      const pane = picturePane(target);
      return !!pane && !(active.current?.pane === pane && active.current.ready);
    }, () => {});
    editor.addEventListener('click', click, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', moveOrEnd, true);
    window.addEventListener('pointerup', moveOrEnd, true);
    window.addEventListener('pointercancel', moveOrEnd, true);
    window.addEventListener('keydown', key);
    window.addEventListener('camera-flush', flush);
    return () => {
      observer.disconnect();stopNative();
      editor.removeEventListener('click', click, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', moveOrEnd, true);
      window.removeEventListener('pointerup', moveOrEnd, true);
      window.removeEventListener('pointercancel', moveOrEnd, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('camera-flush', flush);
      if (active.current) void finish(active.current);
    };
  }, [editor]);

  return mounted?.page && mounted.view ? createPortal(<TabletSurface ref={surface => {mounted.surface=surface;}}
    page={mounted.page} dockedView={mounted.view} paperOverride={mounted.paper} colour={colour} width={width}
    box={box} onBox={setBox} onEdited={()=>{void save(mounted).catch(report);}} showPrecisionControls={false}/>, mounted.overlay) : null;
}
