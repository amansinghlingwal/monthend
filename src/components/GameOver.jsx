import { useEffect, useMemo, useState } from 'react';
import { CAUSES, archetype, daysSurvived } from '../game/engine.js';
import { ensureFonts, renderObituaryBlob } from '../lib/obituary.js';
import { inr, store } from '../lib/api.js';

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export default function GameOver({ game, challenge, onRestart }) {
  const [name, setName] = useState(() => store.get('monthend_name') || '');
  // { url: blob: URL for the <img> (long-press friendly), file: ready-made PNG File for sharing }
  const [shot, setShot] = useState(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [copied, setCopied] = useState(false);

  const won = game.status === 'won';
  const day = daysSurvived(game);
  const title = useMemo(() => archetype(game), [game]);
  const causeText = won ? 'Outlived the month. Respect.' : CAUSES[game.cause];

  useEffect(() => { ensureFonts().then(() => setFontsReady(true)); }, []);
  useEffect(() => {
    if (!fontsReady) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const blob = await renderObituaryBlob({
          name, day, balance: game.money, cause: game.cause, causeText, archetype: title, won,
          seed: game.seed, sanity: game.sanity, cgpa: game.cgpa, dosti: game.dosti,
        });
        if (cancelled) return;
        // The File is built now, not on tap: phones only open the share sheet if navigator.share()
        // is called immediately in the tap handler (no awaiting first).
        setShot({ url: URL.createObjectURL(blob), file: new File([blob], 'monthend-obituary.png', { type: 'image/png' }) });
      } catch { /* leave the placeholder */ }
    }, 60);
    return () => { cancelled = true; clearTimeout(id); };
  }, [fontsReady, name, day, game, causeText, title, won]);
  // Free the previous image's memory whenever a new one replaces it (and on leaving the screen).
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  const onName = (v) => {
    const clean = v.slice(0, 24);
    setName(clean);
    store.set('monthend_name', clean);
  };

  const challengeUrl = `${window.location.origin}/?seed=${game.seed}&beat=${day}&name=${encodeURIComponent(name.trim() || 'Anonymous')}`;

  const who = name.trim() ? `${name.trim()} (me)` : 'I';
  // Roast copy without the link; each target adds the link in the way it expects.
  const roast = won
    ? `${who} survived all 30 days on ₹5,000 in hostel. Title: "${title}" 😎\nSame cards, same month. Bet you go broke before Day 20 👇`
    : `${who} lasted till Day ${day}/30 on ₹5,000 before "${causeText}" 💀\nTitle: "${title}". Same exact cards — beat my Day ${day} if you can 👇`;
  const roastWithLink = `${roast}\n${challengeUrl}`;

  const flashCopied = () => { setCopied(true); setTimeout(() => setCopied(false), 2200); };

  // One-tap targets for when the system share sheet isn't available (desktop, some in-app browsers).
  const enc = encodeURIComponent;
  const targets = [
    { key: 'whatsapp', label: 'WhatsApp', dot: '#25D366', url: `https://wa.me/?text=${enc(roastWithLink)}` },
    { key: 'telegram', label: 'Telegram', dot: '#2AABEE', url: `https://t.me/share/url?url=${enc(challengeUrl)}&text=${enc(roast)}` },
    { key: 'x', label: 'X', dot: '#E8EBF1', url: `https://twitter.com/intent/tweet?text=${enc(roast)}&url=${enc(challengeUrl)}` },
    { key: 'facebook', label: 'Facebook', dot: '#1877F2', url: `https://www.facebook.com/sharer/sharer.php?u=${enc(challengeUrl)}` },
    { key: 'sms', label: 'SMS', dot: '#5EBCE8', url: `sms:?&body=${enc(roastWithLink)}` },
    { key: 'email', label: 'Email', dot: '#EBAF47', url: `mailto:?subject=${enc('Beat my MonthEnd score 💸')}&body=${enc(roastWithLink)}` },
  ];

  const onCopyLink = () => copyText(roastWithLink).then((ok) => ok && flashCopied());

  /** Primary button: the phone's own share sheet lists every installed app (WhatsApp, Instagram,
   *  Telegram, Snapchat, Messages…). Without it, copy the challenge and point at the app buttons. */
  const onChallenge = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'MonthEnd — Survive 30 days on ₹5,000', text: roast, url: challengeUrl });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return; // user closed the sheet
      }
    }
    await onCopyLink();
    document.getElementById('share-targets')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Can this browser hand the PNG to the phone's share sheet (Instagram / WhatsApp / Snapchat Stories)?
  const canShareImage = !!(shot && navigator.canShare?.({ files: [shot.file] }));

  const onSaveImage = () => {
    if (!shot) return;
    const a = document.createElement('a');
    a.href = shot.url;
    a.download = 'monthend-obituary.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  /** Share the image itself. Called synchronously from the tap so the phone allows the share sheet;
   *  the image-only payload is what Instagram/Snapchat need to offer "Story". */
  const onShareImage = () => {
    if (!shot) return;
    if (!canShareImage) { onSaveImage(); return; }
    navigator.share({ files: [shot.file], title: 'My MonthEnd Financial Obituary' })
      .catch((e) => { if (e?.name !== 'AbortError') onSaveImage(); });
  };

  let verdict = null;
  if (challenge) {
    const diff = day - challenge.beat;
    verdict = won && challenge.beat >= 30
      ? `Tied with ${challenge.rival} — both survived the month 🤝`
      : diff > 0
        ? `You beat ${challenge.rival} by ${diff} day${diff === 1 ? '' : 's'} 🏆`
        : diff === 0
          ? `Dead heat with ${challenge.rival} at Day ${day} 😬`
          : `${challenge.rival} still wins by ${-diff} day${diff === -1 ? '' : 's'} 💀`;
  }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-4 pb-44 pt-[max(1.25rem,env(safe-area-inset-top))] min-[360px]:pb-48">
      <div className="text-center">
        <div className={`rise rise-1 font-display text-xs font-bold uppercase tracking-[0.3em] ${won ? 'text-lime' : 'text-coral'}`}>
          {won ? 'You survived the month' : 'Game over'}
        </div>
        <h1 className="rise rise-2 mt-2 font-display text-3xl font-bold leading-tight text-white">
          {won ? 'Month-End Legend' : causeText}
        </h1>
        <p className="rise rise-3 num mt-2 text-sm text-muted">
          Survived <span className="font-semibold text-white">Day {day} / 30</span> · Final balance{' '}
          <span className={`font-semibold ${game.money > 0 ? 'text-lime' : 'text-coral'}`}>{inr(game.money)}</span>
        </p>
        {verdict && (
          <div className="badge-pop mt-3 inline-block rounded-full bg-raised px-4 py-1.5 text-sm font-semibold text-amber" style={{ boxShadow: '0 0 0 1px var(--color-line)' }}>
            {verdict}
          </div>
        )}
      </div>

      <label className="rise rise-4 mt-6 block">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">Your name on the obituary</span>
        <input
          value={name}
          onChange={(e) => onName(e.target.value)}
          placeholder="Anonymous Broke Student"
          maxLength={24}
          className="mt-1.5 w-full rounded-xl bg-surface px-4 py-3 text-base text-white outline-none placeholder:text-muted/60 focus:ring-2 focus:ring-lime"
          style={{ boxShadow: '0 0 0 1px var(--color-line)' }}
        />
      </label>

      <div className="mt-5">
        {shot ? (
          <img
            src={shot.url}
            alt={`MonthEnd financial obituary: survived day ${day} of 30, ${title}`}
            className="obit-in mx-auto block w-[82%] rounded-2xl"
            // Explicitly allow the native long-press menu (Save / Share image) on this image.
            style={{ aspectRatio: '9 / 16', boxShadow: '0 0 0 1px var(--color-line)', WebkitTouchCallout: 'default', WebkitUserSelect: 'auto', userSelect: 'auto' }}
            draggable
          />
        ) : (
          <div className="mx-auto w-[82%] animate-pulse rounded-2xl bg-surface" style={{ aspectRatio: '9 / 16' }} />
        )}
        <div className={`rise rise-4 mx-auto mt-4 grid w-[82%] gap-2 ${canShareImage ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {canShareImage && (
            <button
              type="button"
              onClick={onShareImage}
              disabled={!shot}
              className="press rounded-xl border border-lime/70 bg-lime/10 px-3 py-2.5 text-sm font-semibold text-lime disabled:opacity-40"
            >
              📲 Share to Story
            </button>
          )}
          <button
            type="button"
            onClick={onSaveImage}
            disabled={!shot}
            className="press rounded-xl border border-line px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            ⬇ Save image
          </button>
        </div>
        <p className="rise rise-4 mt-2 text-center text-xs text-muted">
          {canShareImage
            ? 'Pick Instagram, WhatsApp or Snapchat → Story. You can also long-press the image.'
            : 'Save it, then post it to your Story from your gallery.'}
        </p>
      </div>

      {/* Direct share targets (always available; the main button uses the phone's own share sheet). */}
      <section id="share-targets" className="rise rise-4 mt-7" aria-labelledby="share-title">
        <h2 id="share-title" className="text-center text-xs font-semibold uppercase tracking-wider text-muted">
          Send the challenge via
        </h2>
        <div className="mt-3 grid grid-cols-3 gap-1.5 min-[360px]:gap-2">
          {/* Real links, not window.open(): window.open(..., 'noopener') always returns null, which the
              old code mistook for a blocked popup and ALSO navigated this tab. A plain <a target="_blank">
              opens exactly one tab and leaves the game where it is. sms:/mailto: hand off to the app. */}
          {targets.map((t) => (
            <a
              key={t.key}
              href={t.url}
              {...(/^(sms|mailto):/.test(t.url) ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
              className="press flex h-11 items-center justify-center gap-1.5 rounded-xl bg-surface px-1 text-[12px] font-semibold text-white min-[360px]:gap-2 min-[360px]:px-2 min-[360px]:text-[13px]"
              style={{ boxShadow: '0 0 0 1px var(--color-line)' }}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.dot }} aria-hidden />
              <span className="truncate">{t.label}</span>
            </a>
          ))}
        </div>
        <button
          type="button"
          onClick={onCopyLink}
          className="press mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line text-[13px] font-semibold text-white"
        >
          {copied ? '✓ Copied — paste it in Instagram, Snapchat, anywhere' : '🔗 Copy challenge link'}
        </button>
      </section>

      <div className="rise fixed inset-x-0 bottom-0 z-20" style={{ animationDelay: '450ms' }}>
      <div className=" bg-gradient-to-t from-ink via-ink/95 to-transparent px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-5 min-[360px]:px-4">
        <div className="mx-auto flex max-w-md flex-col gap-2">
          <button
            onClick={onChallenge}
            className="press w-full rounded-2xl bg-lime py-3 font-display text-[15px] min-[360px]:py-3.5 min-[360px]:text-base font-bold text-ink"
          >
            {copied ? 'Link copied ✓ — pick an app below' : 'Challenge a Friend ↗'}
          </button>
          <div className="flex gap-2">
            <button onClick={() => onRestart(false)} className="press flex-1 rounded-2xl bg-surface py-2.5 text-[13px] min-[360px]:py-3 min-[360px]:text-sm font-semibold text-white" style={{ boxShadow: '0 0 0 1px var(--color-line)' }}>
              New month ↻
            </button>
            <button onClick={() => onRestart(true)} className="press flex-1 rounded-2xl bg-surface py-2.5 text-[13px] min-[360px]:py-3 min-[360px]:text-sm font-semibold text-white" style={{ boxShadow: '0 0 0 1px var(--color-line)' }}>
              Retry same deck
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
