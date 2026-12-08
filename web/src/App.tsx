import { useEffect, useRef, useState, createContext, useContext, useCallback } from 'react';
import { initOffline, subscribePending, sync } from './offline';
import { useRegisterSW } from 'virtual:pwa-register/react';
import Today from './pages/Today';
import Player from './pages/Player';
import Trends from './pages/Trends';
import Calendar from './pages/Calendar';
import Nutrition from './pages/Nutrition';
import Library from './pages/Library';
import Program from './pages/Program';
import SettingsPage from './pages/Settings';
import { backTarget, initialBackState, pushHash } from './backNav';

export function navigate(hash: string) { location.hash = hash; }

// Back-state lives at module scope, not in component state: it has to be
// current before React re-renders the page you just landed on, and it has to
// survive the remounts background revalidation triggers.
let backState = initialBackState(location.hash);
window.addEventListener('hashchange', () => { backState = pushHash(backState, location.hash); });

/** Top-left button of a detail view: what it reads and where it goes. */
export function backNav(fallback: string): { label: string; go: () => void } {
  const { pop, label } = backTarget(backState, fallback);
  return { label, go: () => (pop ? history.back() : navigate(fallback)) };
}

function useRoute(): string[] {
  const [h, setH] = useState(location.hash);
  useEffect(() => {
    const f = () => setH(location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return (h.replace(/^#\/?/, '') || 'today').split('/');
}

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

const TABS = [
  { id: 'today', label: 'Today', ico: '🏠' },
  { id: 'calendar', label: 'Calendar', ico: '📅' },
  { id: 'trends', label: 'Trends', ico: '📈' },
  { id: 'nutrition', label: 'Food', ico: '🍗' },
  { id: 'library', label: 'Library', ico: '📚' },
  { id: 'program', label: 'Program', ico: '📋' },
];

export default function App() {
  const route = useRoute();
  // Toasts queue instead of replacing each other: a PR announcement must not
  // be stomped by the routine "synced ✓" that lands milliseconds later.
  const [toasts, setToasts] = useState<{ msg: string; id: number }[]>([]);
  const showToast = useCallback((msg: string) => {
    setToasts((q) => [...q, { msg, id: Date.now() + Math.random() }]);
  }, []);
  const toast = toasts[0] ?? null;
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToasts((q) => q.slice(1)), 2200);
    return () => clearTimeout(t);
  }, [toast?.id]);

  // background revalidation: re-render the current page when fresher data arrived
  const [dataV, setDataV] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onFresh = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return; // don't wipe typing
        if (location.hash.includes('player')) return; // never mid-workout
        setDataV((v) => v + 1);
      }, 350);
    };
    window.addEventListener('gym:fresh', onFresh);
    return () => { window.removeEventListener('gym:fresh', onFresh); if (t) clearTimeout(t); };
  }, []);

  // offline write queue: badge count + init.
  // Every write is local-first, so the queue holds an entry for a few ms even
  // on a good connection. Nothing is announced unless the queue has stayed
  // non-empty for 5 s — only then is it really "saved offline".
  const [pending, setPending] = useState(0);
  const [stuck, setStuck] = useState(false);
  const announced = useRef(false); // the offline notice was shown this episode
  const hasPending = pending > 0;
  useEffect(() => {
    if (!hasPending) return;
    const t = setTimeout(() => setStuck(true), 5000);
    return () => { clearTimeout(t); setStuck(false); }; // queue drained: reset
  }, [hasPending]);
  useEffect(() => {
    if (!stuck || announced.current) return;
    announced.current = true;
    showToast('Saved offline — will sync when home');
  }, [stuck, showToast]);
  useEffect(() => {
    initOffline();
    const un = subscribePending(setPending);
    const onSynced = (e: Event) => {
      if (!announced.current) return; // a routine instant flush — nothing to report
      announced.current = false;
      const n = (e as CustomEvent).detail;
      showToast(`Synced ${n} offline ${n === 1 ? 'entry' : 'entries'} ✓`);
    };
    const onBlocked = () => showToast('No connection — this one needs the server');
    window.addEventListener('gym:synced', onSynced);
    window.addEventListener('gym:blocked', onBlocked);
    return () => { un(); window.removeEventListener('gym:synced', onSynced); window.removeEventListener('gym:blocked', onBlocked); };
  }, [showToast]);

  // Service worker: check for a new build whenever the app comes to the foreground
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); };
      document.addEventListener('visibilitychange', check);
      setInterval(check, 60 * 60 * 1000);
    },
  });
  // new builds apply themselves the moment they're detected — the bar remains
  // only as a fallback for the two moments we refuse to reload over:
  // an active workout, or the user mid-typing
  useEffect(() => {
    if (!needRefresh) return;
    const tag = document.activeElement?.tagName;
    if (location.hash.includes('player') || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    updateServiceWorker(true);
  }, [needRefresh, updateServiceWorker]);

  const page = (() => {
    switch (route[0]) {
      case 'player': return <Player workoutId={route[1]} templateId={route[2]} />;
      case 'calendar': return <Calendar date={route[1]} />;
      case 'trends': return <Trends />;
      case 'nutrition': return <Nutrition />;
      case 'library': return <Library exerciseId={route[1]} />;
      case 'program': return <Program templateId={route[1]} />;
      case 'settings': return <SettingsPage />;
      default: return <Today />;
    }
  })();

  const inPlayer = route[0] === 'player';
  return (
    <ToastCtx.Provider value={showToast}>
      <div key={inPlayer ? 'player' : `${route.join('/')}·${dataV}`}>{page}</div>
      {toast && <div className="toast" key={toast.id}>{toast.msg}</div>}
      {stuck && pending > 0 && (
        <button className="pending-chip" onClick={() => sync()} title="Tap to retry sync">
          ⏳ {pending} unsynced
        </button>
      )}
      {needRefresh && (
        <div className="update-bar" role="status">
          <span>Update ready</span>
          <button onClick={() => updateServiceWorker(true)}>Reload</button>
        </div>
      )}
      {!inPlayer && (
        <nav className="tabbar">
          {TABS.map((t) => (
            <a key={t.id} href={'#/' + t.id} className={route[0] === t.id ? 'active' : ''}>
              <span className="ico">{t.ico}</span>{t.label}
            </a>
          ))}
        </nav>
      )}
    </ToastCtx.Provider>
  );
}
