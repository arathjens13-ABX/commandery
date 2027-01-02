import { useEffect, useMemo, useRef, useState } from 'react';
import { FORMATS, formatOfText, parseDeckText, preconToDeck, type ArtCode, type DeckList, type FormatId } from '@commandery/shared';
import { cacheLookup, useCardCache } from '../cards/store';
import { getCardService } from '../cards/service';
import { FormatSelect } from '../components/FormatPicker';
import { Modal } from '../components/Modal';
import { useBrackets, usePrecons } from '../lib/data';
import { useToasts } from '../net/stores';
import { cx, plural } from '../lib/util';
import { artFromList } from '../cards/printings';
import { defaultDeckName, uniqueDeckName, type ImportedDeck, type SavedDeck } from './deckOps';
import { hasVersion } from './formatVersion';
import { artSuffix, EXPORT_STYLES, exportDeck, type ExportStyle } from './exportFormats';
import { leadersTitle, mainSize } from './leaders';
import { shareUrl } from './shareLink';
import { isSpellFactory } from './useDeckAnalysis';
import { getItem, setItem } from '../lib/storage';
import { handPlayed, handPlayedTitle } from './byHand';
import { HandPlayedCards } from './HandPlayed';
import { buildReview, canPairNames, describeImportValidation, ignoredLabel, pickLeader, type ReviewModel } from './importReview';

const MAX_FILE = 2 * 1024 * 1024;
const LINK_RE = /^\s*(https?:\/\/)?(www\.)?(archidekt|moxfield)\.com\/\S+\s*$/i;

type Tab = 'link' | 'paste' | 'precon';
export type ImportMode = 'new' | 'replace';

export function ImportDialog({
  onClose,
  onImport,
  current,
  existingNames = [],
  initialText,
  initialName,
  initialCompanion,
  initialFormat = 'commander',
  initialTab = 'paste',
  title,
}: {
  onClose(): void;
  onImport(deck: ImportedDeck, mode: ImportMode): void;
  current?: SavedDeck | null;
  existingNames?: string[];
  initialText?: string;
  initialName?: string;
  initialCompanion?: string;
  initialFormat?: FormatId;
  initialTab?: Tab;
  title?: string;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [step, setStep] = useState<'input' | 'review'>(initialText ? 'review' : 'input');
  const [text, setText] = useState(initialText ?? '');
  const [url, setUrl] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkErr, setLinkErr] = useState<{ message: string; code?: string } | null>(null);
  const [source, setSource] = useState<ImportedDeck['source']>(undefined);
  const [siteName, setSiteName] = useState(initialName ?? '');
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<ImportMode>('new');
  const [picked, setFormat] = useState<FormatId>(current?.format ?? initialFormat);
  const format = mode === 'replace' && current ? current.format : picked;
  const precons = usePrecons();
  const toast = useToasts((s) => s.push);
  const fileRef = useRef<HTMLInputElement>(null);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const all = (precons.data ?? []).filter((p) => preconToDeck(p, format));
    return (k ? all.filter((p) => `${p.name} ${p.set} ${p.commanders.join(' ')}`.toLowerCase().includes(k)) : all).slice(0, 200);
  }, [precons.data, q, format]);

  const review = (list: string) => {
    setFormat((f) => formatOfText(list) ?? f);
    setStep('review');
  };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_FILE) return toast('That file is too large (limit 2 MB)', 'error');
    try {
      const list = await f.text();
      setText(list);
      setSource(undefined);
      setSiteName('');
      review(list);
      setTab('paste');
    } catch {
      toast('Could not read that file', 'error');
    }
  };

  const fetchLink = async (raw: string) => {
    const u = raw.trim();
    if (!u) return;
    setLinkBusy(true);
    setLinkErr(null);
    try {
      const r = await fetch(`/api/import?url=${encodeURIComponent(u)}`);
      let body: { ok?: boolean; text?: string; name?: string; site?: 'archidekt' | 'moxfield'; id?: string; error?: string; code?: string } = {};
      try {
        body = JSON.parse(await r.text());
      } catch {
      }
      if (!r.ok || !body.ok || !body.text) {
        setLinkErr({ message: body.error ?? (r.status === 404 ? 'This server does not support link import yet. Use Export -> "Copy as text" on the deck site and paste it instead.' : `Import failed (${r.status}). Use Export -> "Copy as text" on the deck site and paste it instead.`), code: body.code });
        return;
      }
      setText(body.text);
      setSiteName(body.name ?? '');
      setSource(body.site && body.id ? { site: body.site, id: body.id, url: u } : undefined);
      review(body.text);
    } catch {
      setLinkErr({ message: 'Could not reach the server. Check your connection, or paste the decklist text instead.', code: 'network' });
    } finally {
      setLinkBusy(false);
    }
  };

  const onPasteText = (v: string) => {
    setText(v);
    if (LINK_RE.test(v) && !v.trim().includes('\n')) {
      setUrl(v.trim());
      setTab('link');
      setText('');
      void fetchLink(v);
    }
  };

  return (
    <Modal title={title ?? (step === 'review' ? 'Review import' : 'Import deck')} onClose={onClose} wide>
      {step === 'input' && current && (
        <div className="row gap wrap small imp-target" role="radiogroup" aria-label="Where to import">
          <span className="muted">Import into:</span>
          <label className="row gap">
            <input type="radio" name="imp-target" checked={mode === 'new'} onChange={() => setMode('new')} /> A new deck
          </label>
          <label className="row gap">
            <input type="radio" name="imp-target" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace "{current.name}"
          </label>
        </div>
      )}
      {step === 'input' && (
        <>
          <div className="tabs" role="tablist">
            <button role="tab" className={cx('tab', tab === 'link' && 'tab-on')} onClick={() => setTab('link')}>
              From link
            </button>
            <button role="tab" className={cx('tab', tab === 'paste' && 'tab-on')} onClick={() => setTab('paste')}>
              Paste text
            </button>
            <button role="tab" className={cx('tab', tab === 'precon' && 'tab-on')} onClick={() => setTab('precon')}>
              {format === 'oathbreaker' ? 'Ready-made decks' : 'Official precons'}{precons.data ? ` (${precons.data.filter((p) => preconToDeck(p, format)).length})` : ''}
            </button>
          </div>
          {tab === 'link' && (
            <form
              className="col gap"
              onSubmit={(e) => {
                e.preventDefault();
                void fetchLink(url);
              }}
            >
              <p className="muted small">Paste a public Archidekt or Moxfield deck link (or just the deck id). You get to review the cards before anything is saved.</p>
              <div className="row gap">
                <input className="input grow" placeholder="https://archidekt.com/decks/123456  or  https://moxfield.com/decks/..." value={url} onChange={(e) => setUrl(e.target.value)} autoFocus aria-label="Deck link" />
                <button className="btn btn-primary" disabled={!url.trim() || linkBusy}>
                  {linkBusy ? 'Fetching...' : 'Fetch deck'}
                </button>
              </div>
              {linkErr && (
                <div className="error-box" role="alert">
                  {linkErr.message}
                  <div className="row gap" style={{ marginTop: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('paste')}>
                      Paste the text instead
                    </button>
                  </div>
                </div>
              )}
              <p className="muted small">Link import runs through this server and can be blocked by the deck site. If it fails, open the deck, choose Export, Copy as text, and paste it on the next tab.</p>
            </form>
          )}
          {tab === 'paste' && (
            <div className="col gap">
              <p className="muted small">
                Paste a decklist from Moxfield, Archidekt, MTGO, Arena or plain text ("1 Sol Ring"), or drop a .txt / .dek / .csv file. Commanders are read from a Commander section (Oathbreakers and signature spells from theirs), <code>[Commander]</code> tags or *CMDR*.
              </p>
              <textarea
                className="input mono"
                rows={12}
                value={text}
                onChange={(e) => onPasteText(e.target.value)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void loadFile(e.dataTransfer.files[0]);
                }}
                placeholder={"Commander\n1 Atraxa, Praetors' Voice\n\nDeck\n1 Sol Ring\n..."}
                aria-label="Decklist text"
                autoFocus
              />
              <div className="row gap wrap">
                <input ref={fileRef} type="file" accept=".txt,.dek,.csv,.tsv,text/plain,text/csv,text/xml" hidden onChange={(e) => {
                    const el = e.target;
                    void loadFile(el.files?.[0]).finally(() => { el.value = ''; });
                  }} />
                <button className="btn" onClick={() => fileRef.current?.click()}>
                  Upload file
                </button>
                <span className="grow" />
                <button
                  className="btn btn-primary"
                  disabled={!text.trim()}
                  onClick={() => {
                    setSource(undefined);
                    setSiteName('');
                    review(text);
                  }}
                >
                  Review import
                </button>
              </div>
            </div>
          )}
          {tab === 'precon' && (
            <div className="col gap">
              {mode === 'new' && (
                <label className="row gap small">
                  Format
                  <FormatSelect value={format} onChange={setFormat} />
                  {hasVersion(format) && <span className="muted">Cards that {format === 'brawl' ? 'are banned in Brawl or not on MTG Arena' : `are banned in ${FORMATS[format].name}`} are exchanged.</span>}
                </label>
              )}
              <input className="input" placeholder="Search precons by name, set or commander..." value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              {precons.error && <div className="error-box">Could not load precons: {precons.error}</div>}
              {!precons.data && !precons.error && <div className="muted">Loading precons...</div>}
              <div className="precon-list">
                {list.map((p) => (
                  <div key={p.id} className="precon-row">
                    <div className="grow">
                      <strong>{p.name}</strong> <span className="badge">{p.set}</span>
                      {p.year ? <span className="muted small"> {p.year}</span> : null}
                      <div className="muted small">{p.commanders.join(' + ')}</div>
                    </div>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const d = preconToDeck(p, format)!;
                        onImport({ ...d, check: { ok: true, errors: 0, at: Date.now() } }, mode);
                        toast(`Imported ${p.name}: ${d.commanders.length + d.cards.reduce((n, c) => n + c.count, 0)} cards`, 'good');
                        onClose();
                      }}
                    >
                      Import
                    </button>
                  </div>
                ))}
                {precons.data && !list.length && <div className="muted">No matching precons.</div>}
              </div>
            </div>
          )}
        </>
      )}
      {step === 'review' && (
        <ReviewStep
          text={text}
          source={source}
          siteName={siteName}
          current={current ?? null}
          existingNames={existingNames}
          initialCompanion={initialCompanion}
          format={format}
          setFormat={setFormat}
          mode={mode}
          setMode={setMode}
          onBack={() => setStep('input')}
          onDone={(deck, m, summary, kind) => {
            onImport(deck, m);
            toast(summary, kind);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

function ReviewStep({
  text,
  source,
  siteName,
  current,
  existingNames,
  initialCompanion,
  format,
  setFormat,
  mode,
  setMode,
  onBack,
  onDone,
}: {
  initialCompanion?: string;
  format: FormatId;
  setFormat(f: FormatId): void;
  text: string;
  source: ImportedDeck['source'];
  siteName: string;
  current: SavedDeck | null;
  existingNames: string[];
  mode: ImportMode;
  setMode(m: ImportMode): void;
  onBack(): void;
  onDone(deck: ImportedDeck, mode: ImportMode, summary: string, kind: 'good' | 'info'): void;
}) {
  const parsed = useMemo(() => parseDeckText(text, format), [text, format]);
  const rev = useCardCache((s) => s.rev);
  const ensureNames = useCardCache((s) => s.ensureNames);
  const brackets = useBrackets().data;
  const [ready, setReady] = useState(false);
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [cmdOverride, setCmdOverride] = useState<string[] | null>(null);
  const [fixes, setFixes] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});

  const allNames = useMemo(
    () => [
      ...parsed.deck.commanders,
      ...parsed.deck.cards.map((c) => c.name),
      ...parsed.firstBlock,
      ...parsed.ignored.filter((i) => i.name && i.section !== 'tokens').map((i) => i.name!),
      ...(initialCompanion ? [initialCompanion] : []),
    ],
    [parsed, initialCompanion],
  );
  useEffect(() => {
    let live = true;
    setReady(false);
    void ensureNames(allNames).finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [allNames, ensureNames]);

  const lookup = useMemo(() => cacheLookup(), [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const model: ReviewModel = useMemo(() => buildReview(parsed, lookup, { commanders: cmdOverride, fixes, suggestions, brackets }), [parsed, lookup, cmdOverride, fixes, suggestions, brackets]);

  // "did you mean" for every unresolved name
  const unknownNames = useMemo(() => (ready ? model.unknown.filter((u) => !u.replacedWith).map((u) => u.name).slice(0, 40) : []), [ready, model.unknown]);
  const unknownKey = unknownNames.join('\n');
  useEffect(() => {
    const need = unknownNames.filter((n) => !(n in suggestions));
    if (!need.length) return;
    let live = true;
    getCardService()
      .suggest(need, 3)
      .then((res) => live && setSuggestions((s) => ({ ...s, ...Object.fromEntries(need.map((n, i) => [n, res[i] ?? []])) })))
      .catch(() => live && setSuggestions((s) => ({ ...s, ...Object.fromEntries(need.map((n) => [n, []])) })));
    return () => {
      live = false;
    };
  }, [unknownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const companion = model.companion ?? initialCompanion;
  const byHand = useMemo(() => handPlayed({ ...model.deck, companion }, lookup), [model.deck, companion, lookup]);

  const cardKey = [...model.deck.commanders, ...model.deck.cards.map((c) => c.name)].join('\n');
  const [listArt, setListArt] = useState<Record<string, ArtCode>>({});
  const [useListArt, setUseListArt] = useState(true);
  const artJob = useRef<Promise<Record<string, ArtCode>>>(Promise.resolve({}));
  useEffect(() => {
    if (!ready) return;
    let live = true;
    artJob.current = artFromList(parsed.printings, model.deck, lookup).catch(() => ({}));
    void artJob.current.then((a) => live && setListArt(a));
    return () => {
      live = false;
    };
  }, [ready, parsed.printings, cardKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const artCount = Object.keys(listArt).length;

  const defaultName = useMemo(() => defaultDeckName({ ...model.deck, name: siteName || parsed.detectedName || '' }), [model.deck, siteName, parsed.detectedName]);
  const chosenName = (nameEdit ?? defaultName).trim() || 'Imported deck';
  const existing = mode === 'replace' && current ? existingNames.filter((n) => n !== current.name) : existingNames;
  const finalName = mode === 'replace' && current && nameEdit == null ? current.name : uniqueDeckName(existing, chosenName);
  const dup = finalName.toLowerCase() !== chosenName.toLowerCase() && !(mode === 'replace' && current && nameEdit == null);

  const isSpell = isSpellFactory(lookup, format);
  const leaders = model.commanders.filter((n) => !isSpell(n));
  const spells = model.commanders.filter(isSpell);
  const pickCommander = (idx: 0 | 1, name: string) => {
    const next = pickLeader(lookup, leaders, idx, name);
    setCmdOverride([...next, ...spells.slice(0, Math.max(1, next.length))]);
  };
  const pickSpell = (idx: number, name: string) => {
    const next = [...spells];
    next[idx] = name;
    setCmdOverride([...leaders, ...new Set(next.filter(Boolean))]);
  };
  const first = leaders[0];
  const firstCard = first ? lookup(first) : undefined;
  const partnerOptions = first && firstCard?.partner ? model.candidates.filter((n) => n !== first && canPairNames(lookup, first, n)) : [];
  const { leader } = FORMATS[format];

  const nothing = ready && model.matched === 0;
  const [saving, setSaving] = useState(false);
  const doImport = async () => {
    setSaving(true);
    const art = useListArt ? await Promise.race([artJob.current, new Promise<Record<string, ArtCode>>((r) => setTimeout(() => r({}), 4000))]) : {};
    const deck: ImportedDeck = {
      ...model.deck,
      name: finalName,
      categories: model.categories,
      source,
      check: model.validation ? { ok: model.validation.ok, errors: model.validation.errors.length, at: Date.now() } : undefined,
      skipped: model.skipped,
      companion,
      ...(Object.keys(art).length ? { art } : {}),
    };
    const parts = [`Imported ${model.matched}/${model.requested} cards`];
    if (model.unknownCount) parts.push(`${model.unknownCount} not found`);
    if (model.ignoredCount) parts.push(`${model.ignoredCount} ignored`);
    onDone(deck, mode, parts.join(', '), model.unknownCount ? 'info' : 'good');
  };

  return (
    <div className="col gap imp-review">
      {!ready ? (
        <div className="muted">Checking cards against the card database...</div>
      ) : (
        <>
          <div className="imp-summary" role="status">
            <span className={cx('badge', model.matched ? 'badge-good' : 'badge-bad')}>{model.matched} matched</span>
            {model.unknownCount > 0 && <span className="badge badge-bad">{model.unknownCount} not found</span>}
            {model.ignoredCount > 0 && <span className="badge">{model.ignoredCount} ignored</span>}
            {model.unreadable.length > 0 && <span className="badge badge-warn">{model.unreadable.length} unreadable</span>}
            {model.validation && (() => {
              const note = describeImportValidation(model.validation, model.matched, format);
              return <span className={cx('badge', note.tone === 'good' ? 'badge-good' : note.tone === 'warn' ? 'badge-warn' : '')} title={note.title}>{note.text}</span>;
            })()}
            {byHand.length > 0 && <span className="badge badge-warn">{byHand.length} not fully automatic</span>}
            {companion && <span className="badge" title={`Kept in its own slot; not counted in the ${FORMATS[format].deckSize}`}>Companion: {companion}</span>}
          </div>

          <div className="imp-section">
            <label className="imp-label" htmlFor="imp-name">
              Deck name
            </label>
            <input id="imp-name" className="input" value={nameEdit ?? defaultName} onChange={(e) => setNameEdit(e.target.value)} maxLength={120} />
            {dup && <div className="warn-line small">A deck named "{chosenName}" already exists; this one will be saved as "{finalName}".</div>}
            {current && (
              <div className="row gap wrap small" role="radiogroup" aria-label="Where to import">
                <label className="row gap">
                  <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> Create a new deck
                </label>
                <label className="row gap">
                  <input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace the contents of "{current.name}"
                </label>
              </div>
            )}
          </div>

          <div className="imp-section">
            <div className="imp-label">Format</div>
            {mode === 'replace' ? <span>{FORMATS[format].name}</span> : <FormatSelect value={format} onChange={setFormat} />}
          </div>

          <div className="imp-section">
            <div className="imp-label">{leadersTitle({ format, commanders: model.commanders })}</div>
            <div className="row gap wrap">
              <select className="input grow" value={leaders[0] ?? ''} onChange={(e) => pickCommander(0, e.target.value)} aria-label={leader === 'commander' ? 'Commander' : leader}>
                <option value="">{model.candidates.length ? '(none - pick one)' : '(no eligible card in this list)'}</option>
                {model.candidates.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {(partnerOptions.length > 0 || leaders.length === 2) && (
                <select className="input grow" value={leaders[1] ?? ''} onChange={(e) => pickCommander(1, e.target.value)} aria-label="Partner or Background">
                  <option value="">(no partner)</option>
                  {[...new Set([...(leaders[1] ? [leaders[1]] : []), ...partnerOptions])].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              )}
              {format === 'oathbreaker' &&
                Array.from({ length: Math.max(1, leaders.length) }, (_, i) => (
                  <select key={i} className="input grow" value={spells[i] ?? ''} onChange={(e) => pickSpell(i, e.target.value)} aria-label={leaders.length > 1 ? `Signature spell ${i + 1}` : 'Signature spell'}>
                    <option value="">{model.spells.length ? '(no signature spell - pick one)' : '(no instant or sorcery in this list)'}</option>
                    {model.spells.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                ))}
            </div>
            <div className="muted small">
              {leaders.length === 0
                ? `No ${leader} detected. Pick one above, or set it later in the deck editor.`
                : model.commanderSource === 'first-block'
                  ? 'Guessed from the first block of the list (the cards before the first blank line).'
                  : model.commanderSource === 'sideboard'
                    ? 'Taken from the sideboard (MTGO keeps the commander there).'
                    : model.commanderSource === 'chosen'
                      ? 'Chosen by you.'
                      : 'Read from the list.'}
            </div>
          </div>

          {artCount > 0 && (
            <label className="row gap imp-section imp-art">
              <input type="checkbox" checked={useListArt} onChange={(e) => setUseListArt(e.target.checked)} />
              <span>Use the art this list names ({plural(artCount, 'card')}). You can change it per card later.</span>
            </label>
          )}

          {model.unknown.length > 0 && (
            <div className="imp-section">
              <div className="imp-label">Not found ({model.unknownCount})</div>
              <div className="muted small">These will be skipped unless you pick a replacement. They are kept in the deck's "Needs attention" list.</div>
              <ul className="imp-unknown plain-list">
                {model.unknown.map((u) => (
                  <li key={u.name} className="row gap wrap">
                    <span className="mono imp-badname">
                      {u.count > 1 ? `${u.count}x ` : ''}
                      {u.name}
                    </span>
                    {u.replacedWith ? (
                      <>
                        <span className="badge badge-good">replaced with {u.replacedWith}</span>
                        <button className="btn btn-xs" onClick={() => setFixes((f) => { const n = { ...f }; delete n[u.name]; return n; })}>
                          Undo
                        </button>
                      </>
                    ) : u.suggestions.length ? (
                      <>
                        <span className="muted small">Did you mean</span>
                        {u.suggestions.map((s) => (
                          <button key={s} className="btn btn-xs" onClick={() => setFixes((f) => ({ ...f, [u.name]: s }))}>
                            {s}
                          </button>
                        ))}
                      </>
                    ) : (
                      <span className="muted small">no close match</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {byHand.length > 0 && (
            <div className="imp-section imp-by-hand">
              <div className="imp-label">{handPlayedTitle(byHand.length)}</div>
              <HandPlayedCards cards={byHand} format={format} />
            </div>
          )}

          {model.ignored.length > 0 && (
            <details className="imp-section">
              <summary>
                Ignored ({model.ignoredCount}): {ignoredSummary(model)}
              </summary>
              <ul className="plain-list small imp-ignored">
                {model.ignored.map((i, k) => (
                  <li key={k}>
                    <span className="badge">{ignoredLabel(i.section)}</span> {i.count && i.count > 1 ? `${i.count}x ` : ''}
                    {i.name ?? i.line}
                  </li>
                ))}
              </ul>
              <div className="muted small">Sideboard, maybeboard, companion and token lines are never added to the {mainSize(format)}.</div>
            </details>
          )}

          {model.unreadable.length > 0 && (
            <details className="imp-section">
              <summary>Unreadable lines ({model.unreadable.length})</summary>
              <ul className="plain-list small mono">
                {model.unreadable.slice(0, 50).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </details>
          )}

          {nothing && <div className="error-box">No cards in this list matched the card database, so there is nothing to import. Check the text, or go back and try another format.</div>}
        </>
      )}
      <div className="row gap end imp-actions">
        <button className="btn" onClick={onBack}>
          Back
        </button>
        <button className="btn btn-primary" disabled={!ready || nothing || saving} onClick={() => void doImport()}>
          {mode === 'replace' && current ? 'Replace deck' : 'Import'} {ready && model.matched ? `${model.matched} cards` : ''}
        </button>
      </div>
    </div>
  );
}

function ignoredSummary(m: ReviewModel): string {
  const by = new Map<string, number>();
  for (const i of m.ignored) by.set(i.section, (by.get(i.section) ?? 0) + (i.count ?? 1));
  return [...by.entries()].map(([k, v]) => `${ignoredLabel(k)} ${v}`).join(', ');
}

export async function copyShareLink(d: { name: string; format: DeckList['format']; commanders: string[]; cards: DeckList['cards']; companion?: string; art?: DeckList['art'] }): Promise<void> {
  const toast = useToasts.getState().push;
  try {
    const lookup = cacheLookup();
    const at = (n: string) => `${n}${artSuffix(d.art?.[lookup(n)?.id ?? ''])}`;
    const url = await shareUrl({ ...d, commanders: d.commanders.map(at), cards: d.cards.map((c) => ({ ...c, name: at(c.name) })) });
    try {
      await navigator.clipboard.writeText(url);
      toast(`Share link copied (${Math.round(url.length / 100) / 10} KB). Anyone with it can import this deck.`, 'good');
    } catch {
      window.prompt('Copy this share link', url);
    }
  } catch {
    toast('Could not build the share link', 'error');
  }
}

export function ExportDialog({ deck, saved, onClose }: { deck: DeckList; saved?: SavedDeck | null; onClose(): void }) {
  const rev = useCardCache((s) => s.rev);
  const lookup = useMemo(() => cacheLookup(), [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const [style, setStyle] = useState<ExportStyle>(() => (getItem('commandery.exportStyle') as ExportStyle) || 'plain');
  const [setCodes, setSetCodes] = useState(true);
  const [cats, setCats] = useState(false);
  const text = useMemo(() => exportDeck(deck, lookup, { style, setCodes, categories: cats, categoryMap: saved?.categories, companion: saved?.companion }), [deck, lookup, style, setCodes, cats, saved]);
  const toast = useToasts((s) => s.push);
  const info = EXPORT_STYLES.find((x) => x.id === style)!;
  return (
    <Modal title={`Export: ${deck.name}`} onClose={onClose}>
      <div className="col gap">
        <div className="row gap wrap" role="radiogroup" aria-label="Export format">
          {EXPORT_STYLES.map((x) => (
            <button key={x.id} role="radio" aria-checked={style === x.id} className={cx('btn btn-sm', style === x.id && 'btn-on')} onClick={() => { setStyle(x.id); setItem('commandery.exportStyle', x.id); }}>
              {x.label}
            </button>
          ))}
        </div>
        <div className="muted small">{info.help}</div>
        <div className="row gap wrap small">
          <label className="row gap">
            <input type="checkbox" checked={setCodes && style !== 'plain'} disabled={style === 'plain'} onChange={(e) => setSetCodes(e.target.checked)} /> Set codes and collector numbers
          </label>
          <label className="row gap">
            <input type="checkbox" checked={cats} onChange={(e) => setCats(e.target.checked)} /> Categories (Ramp, Removal, Lands...)
          </label>
        </div>
        <textarea className="input mono" rows={14} readOnly value={text} onFocus={(e) => e.currentTarget.select()} aria-label="Decklist text" />
      </div>
      <div className="row gap end wrap" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => void copyShareLink({ ...deck, companion: saved?.companion })} title="A link that contains the whole deck; no account or server needed">
          Copy share link
        </button>
        <button
          className="btn"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = `${deck.name.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'deck'}.txt`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Download .txt
        </button>
        <button
          className="btn btn-primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast('Decklist copied', 'good');
            } catch {
              toast('Copy failed - select the text and copy manually', 'error');
            }
          }}
        >
          Copy
        </button>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
