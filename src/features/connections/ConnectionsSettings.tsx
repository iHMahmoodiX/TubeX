// Settings for Google sign-in, the YouTube Data API key and the optional AI provider. Keys stay in this
// browser profile.
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { Avatar, Button, Card, ConfirmButton, Field, Meter, Notice, Switch } from '../../components/ui';
import { useToast } from '../../components/toasts';
import { useI18n } from '../../i18n';
import { AI_PRESETS, AiError, cleanAi, listModels, presetOf, probeModel, type AiPreset } from '../../integrations/ai/provider';
import { geminiModelNotice, groupModels, isGeminiUrl, newestModel, suggestGeminiModel } from '../../domain/aiModels';
import { YT_BASE } from '../../integrations/youtube/client';
import { videoCategories } from '../../integrations/youtube/api';
import { hasOrigin, originPattern, requestOrigin } from '../../platform/permissions';
import { cacheClear } from '../../storage/cache';
import { saveIntegrations, type AiSettings, type YouTubeSettings } from '../../storage/integrations';
import { ErrorNotice } from './ErrorNotice';
import { useAuthStatus, useGoogle, useIntegrations, useRefreshIds, useSignInServer, useUsage } from './useConnections';
import { ReconnectAllButton, ReconnectButton } from './Reconnect';
import { saveSignInServer, setActiveChannel, signIn, signOut, type ChannelAuth } from '../../integrations/google/auth';
import { isSupabaseFunctionUrl, normalizeServerUrl } from '../../integrations/google/codeFlow';
import '../core/core.css';

export function StatusPill({ on, children }: { on: boolean | 'warn'; children: ReactNode }) {
  return (
    <span className="core-status" data-on={String(on)}>
      <span className="dot" aria-hidden="true" />
      {children}
    </span>
  );
}

function SecretInput({ id, value, onChange, describedBy }: { id: string; value: string; onChange: (v: string) => void; describedBy?: string }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div className="core-secret">
      <input
        id={id}
        aria-describedby={describedBy}
        className="input ltr mono"
        dir="ltr"
        type={show ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
      />
      <Button size="s" variant="ghost" aria-pressed={show} onClick={() => setShow((v) => !v)}>
        <Icon name="eye" />
        {show ? t('conn.hide') : t('conn.show')}
      </Button>
    </div>
  );
}

const meterTone = (pct: number) => (pct >= 95 ? 'danger' : pct >= 80 ? 'warning' : undefined);

/** YouTube units today and AI requests this month, against the local caps. */
function UsageSummary() {
  const { t, lang } = useI18n();
  const saved = useIntegrations();
  const usage = useUsage();
  const num = new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US');
  const ytCap = saved.youtube.dailyUnitCap;
  const aiCap = saved.ai.monthlyRequestCap;
  const ytPct = ytCap ? (usage.ytUnits / ytCap) * 100 : 0;
  const aiPct = aiCap ? (usage.aiRequests / aiCap) * 100 : 0;
  return (
    <div className="core-usage" data-testid="usage-summary">
      <div>
        <span className="small muted">{t('core.conn.ytToday')}</span>
        <span>
          <b>{num.format(usage.ytUnits)}</b> <span className="muted small">/ {ytCap ? num.format(ytCap) : '∞'}</span>
        </span>
        <Meter value={ytPct} tone={ytCap ? meterTone(ytPct) : 'muted'} label={t('core.conn.ytToday')} />
        <span className="xsmall faint">{t('core.conn.ytTodayHelp')}</span>
        <span className="xsmall faint" data-testid="yt-searches">
          {t('core.conn.ytSearchesToday', { n: num.format(usage.ytSearches), cap: saved.youtube.dailySearchCap ? num.format(saved.youtube.dailySearchCap) : '∞' })}
        </span>
      </div>
      <div>
        <span className="small muted">{t('core.conn.aiMonth')}</span>
        <span>
          <b>{num.format(usage.aiRequests)}</b> <span className="muted small">/ {aiCap ? num.format(aiCap) : '∞'}</span>
        </span>
        <Meter value={aiPct} tone={aiCap ? meterTone(aiPct) : 'muted'} label={t('core.conn.aiMonth')} />
        <span className="xsmall faint">{t('core.conn.aiMonthHelp', { tin: num.format(usage.aiInputTokens), tout: num.format(usage.aiOutputTokens) })}</span>
      </div>
    </div>
  );
}

const PROVIDERS: { id: AiPreset; icon: IconName }[] = [
  { id: 'ollama', icon: 'lock' },
  { id: 'gemini', icon: 'sparkle' },
  { id: 'custom', icon: 'link' },
];

function AiSection() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const saved = useIntegrations();
  const usage = useUsage();
  const [ai, setAi] = useState<AiSettings>(saved.ai);
  const [granted, setGranted] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [autoPicked, setAutoPicked] = useState<{ model: string; to: string } | null>(null);
  const notice = geminiModelNotice(ai.baseUrl, ai.model);
  const replacement = notice ? suggestGeminiModel(ai.model, models) : null;
  const gemini = isGeminiUrl(ai.baseUrl);
  const groups = groupModels(models, gemini);
  const known = [...groups.aliases, ...groups.stable, ...groups.preview, ...groups.other];

  useEffect(() => {
    if (saved.loaded) setAi(saved.ai);
  }, [saved.loaded, saved.ai]);
  useEffect(() => {
    void hasOrigin(ai.baseUrl).then(setGranted);
  }, [ai.baseUrl]);

  const preset = presetOf(ai);
  const choosePreset = (p: AiPreset) => {
    setModels([]);
    setAutoPicked(null);
    if (p === 'custom') return setAi({ ...ai, baseUrl: preset === 'custom' ? ai.baseUrl : '' });
    setAi({ ...ai, baseUrl: AI_PRESETS[p].baseUrl, model: AI_PRESETS[p].model });
  };
  const validUrl = !!originPattern(ai.baseUrl);
  const dirty = JSON.stringify(cleanAi(ai)) !== JSON.stringify(saved.ai);

  /** Loads the model list; when the current model is not offered, switches the form to the newest one. */
  const loadModels = async (current: AiSettings): Promise<{ next: AiSettings; count: number }> => {
    const ids = await listModels(current);
    setModels(ids);
    const g = groupModels(ids, isGeminiUrl(current.baseUrl));
    const all = [...g.aliases, ...g.stable, ...g.preview, ...g.other];
    const model = cleanAi(current).model;
    if (all.length && !all.includes(model)) {
      const to = newestModel(ids);
      if (to) {
        setAutoPicked({ model, to });
        const next = { ...current, model: to };
        setAi(next);
        return { next, count: all.length };
      }
    }
    return { next: current, count: all.length };
  };

  // Once the key is saved and the host allowed, show the list without a click (no permission prompt needed).
  useEffect(() => {
    if (!saved.loaded || !granted || !saved.ai.baseUrl || (presetOf(saved.ai) !== 'ollama' && !saved.ai.apiKey) || models.length) return;
    void listModels(saved.ai)
      .then(setModels)
      .catch(() => undefined);
  }, [saved.loaded, granted, saved.ai.baseUrl, saved.ai.apiKey]);

  const save = async () => {
    setError(null);
    setOk(null);
    const clean = cleanAi(ai);
    // Permission first: the browser only shows its prompt during the click.
    const allowed = ai.enabled && validUrl ? await requestOrigin(clean.baseUrl) : true;
    setGranted(validUrl ? await hasOrigin(clean.baseUrl) : false);
    setAi(clean);
    setAutoPicked(null);
    await saveIntegrations({ ...saved, ai: clean });
    toast(allowed ? t('conn.saved') : t('conn.savedNoPermission'));
  };

  const fetchModels = async () => {
    setError(null);
    setOk(null);
    setFetching(true);
    try {
      if (!(await requestOrigin(ai.baseUrl))) throw new AiError('permission');
      setGranted(true);
      await loadModels(ai);
    } catch (e) {
      setError(e);
    } finally {
      setFetching(false);
    }
  };

  const test = async () => {
    setError(null);
    setOk(null);
    setTesting(true);
    try {
      if (!(await requestOrigin(ai.baseUrl))) throw new AiError('permission');
      setGranted(true);
      const { next, count } = await loadModels(ai);
      await probeModel(next);
      setOk(t('conn.aiOkModel', { n: count, model: cleanAi(next).model }));
    } catch (e) {
      setError(e);
    } finally {
      setTesting(false);
    }
  };

  const num = new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US');
  const status = saved.ai.enabled ? (granted === false ? 'warn' : true) : false;
  return (
    <Card
      data-testid="ai-settings"
      aria-labelledby="ai-h"
      title={
        <span className="row" style={{ gap: 12 }}>
          <span className="core-section-icon" aria-hidden="true">
            <Icon name="sparkle" />
          </span>
          <span id="ai-h">{t('settings.ai')}</span>
        </span>
      }
      actions={<StatusPill on={status}>{saved.ai.enabled ? (granted === false ? t('core.conn.needsAllow') : t('conn.on')) : t('conn.off')}</StatusPill>}
    >
      <p className="small muted">{t('conn.aiIntro')}</p>
      <Switch checked={ai.enabled} onChange={(v) => setAi({ ...ai, enabled: v })} label={<strong>{t('conn.aiEnable')}</strong>} />
      <div className="core-providers" role="radiogroup" aria-label={t('conn.provider')}>
        {PROVIDERS.map((p) => (
          <label key={p.id} className="core-provider" data-checked={preset === p.id}>
            <input type="radio" name="ai-provider" value={p.id} checked={preset === p.id} onChange={() => choosePreset(p.id)} />
            <span className="core-provider-top">
              <span className="core-provider-icon" aria-hidden="true">
                <Icon name={p.id === preset ? 'check' : p.icon} />
              </span>
              <strong className="small">{t(`conn.preset.${p.id}`)}</strong>
            </span>
            <span className="xsmall muted">{t(`core.conn.provider.${p.id}`)}</span>
          </label>
        ))}
      </div>
      <p className="small muted">{t(`conn.presetHelp.${preset}`)}</p>
      <div className="grid-2">
        <Field label={t('conn.baseUrl')} help={validUrl || !ai.baseUrl ? undefined : t('conn.baseUrlInvalid')}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              className="input ltr"
              dir="ltr"
              spellCheck={false}
              placeholder="https://…/v1"
              value={ai.baseUrl}
              onChange={(e) => setAi({ ...ai, baseUrl: e.target.value.trim().replace(/\/+$/, '') })}
            />
          )}
        </Field>
        <Field label={t('conn.model')}>
          {({ id }) => (
            <input
              id={id}
              className="input ltr"
              dir="ltr"
              spellCheck={false}
              data-testid="ai-model-input"
              value={ai.model}
              onChange={(e) => {
                setAutoPicked(null);
                setAi({ ...ai, model: e.target.value.trim() });
              }}
            />
          )}
        </Field>
      </div>
      <div className="stack-s" data-testid="ai-models">
        <div className="row">
          {known.length > 0 && (
            <select
              className="input ltr"
              dir="ltr"
              aria-label={t('conn.modelsPick')}
              data-testid="ai-model-select"
              style={{ maxWidth: 360 }}
              value={known.includes(ai.model) ? ai.model : ''}
              onChange={(e) => {
                setAutoPicked(null);
                if (e.target.value) setAi({ ...ai, model: e.target.value });
              }}
            >
              <option value="">{t('conn.modelsPick')}</option>
              {(['aliases', 'stable', 'preview', 'other'] as const).map((k) =>
                groups[k].length ? (
                  <optgroup key={k} label={t(`conn.modelsGroup.${k}`)}>
                    {groups[k].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </optgroup>
                ) : null,
              )}
            </select>
          )}
          <Button size="s" onClick={() => void fetchModels()} disabled={!validUrl || fetching} data-testid="ai-models-fetch">
            {fetching ? t('conn.modelsFetching') : t('conn.modelsFetch')}
          </Button>
          {known.length > 0 && <span className="xsmall muted">{t('conn.modelsCount', { n: known.length })}</span>}
        </div>
        {groups.aliases.length > 0 && <p className="xsmall faint">{t('conn.aliasHelp')}</p>}
        {autoPicked && (
          <Notice tone="info">
            <span data-testid="ai-model-auto">{t('conn.modelAuto', autoPicked)}</span>
          </Notice>
        )}
      </div>
      <Field label={`${t('conn.apiKey')} ${preset === 'ollama' ? `(${t('common.optional')})` : ''}`} help={t('conn.keyStorage')}>
        {({ id, describedBy }) => <SecretInput id={id} describedBy={describedBy} value={ai.apiKey} onChange={(v) => setAi({ ...ai, apiKey: v })} />}
      </Field>
      <Field label={t('conn.monthlyCap')} help={t('conn.monthlyCapHelp')}>
        {({ id, describedBy }) => (
          <input
            id={id}
            aria-describedby={describedBy}
            className="input"
            type="number"
            min={0}
            step={50}
            style={{ maxWidth: 160 }}
            value={ai.monthlyRequestCap}
            onChange={(e) => setAi({ ...ai, monthlyRequestCap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
        )}
      </Field>
      <p className="xsmall faint" data-testid="ai-usage">
        {t('conn.aiUsage', {
          n: num.format(usage.aiRequests),
          cap: saved.ai.monthlyRequestCap ? num.format(saved.ai.monthlyRequestCap) : '∞',
          tin: num.format(usage.aiInputTokens),
          tout: num.format(usage.aiOutputTokens),
        })}
      </p>
      {granted === false && ai.enabled && validUrl && <Notice tone="warning">{t('conn.needsPermission')}</Notice>}
      {(notice || replacement) && (
        <Notice tone={notice?.past ? 'error' : 'warning'}>
          <div className="stack-s" data-testid="ai-model-notice">
            <p>
              {notice
                ? t(notice.past ? 'conn.modelRetired' : 'conn.modelRetiring', { model: notice.model, date: notice.retirement.date, to: notice.retirement.to })
                : t('conn.modelSuggest', { model: ai.model })}
            </p>
            {replacement && (
              <div className="row">
                <Button size="s" variant="primary" onClick={() => setAi({ ...ai, model: replacement })}>
                  {t('conn.modelSwitch', { model: replacement })}
                </Button>
                <span className="xsmall muted">{t('conn.modelSwitchHelp')}</span>
              </div>
            )}
          </div>
        </Notice>
      )}
      <div className="row">
        <Button variant="primary" onClick={() => void save()} disabled={!dirty && granted !== false}>
          {t('conn.saveAndAllow')}
        </Button>
        <Button onClick={() => void test()} disabled={!validUrl || testing}>
          <Icon name="pulse" />
          {testing ? t('conn.testing') : t('conn.test')}
        </Button>
      </div>
      {ok && <Notice tone="success">{ok}</Notice>}
      <ErrorNotice error={error} />
    </Card>
  );
}

function YouTubeSection() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const saved = useIntegrations();
  const usage = useUsage();
  const [yt, setYt] = useState<YouTubeSettings>(saved.youtube);
  const [granted, setGranted] = useState<boolean | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (saved.loaded) setYt(saved.youtube);
  }, [saved.loaded, saved.youtube]);
  useEffect(() => {
    void hasOrigin(YT_BASE).then(setGranted);
  }, []);
  const dirty = JSON.stringify(yt) !== JSON.stringify(saved.youtube);

  const save = async () => {
    setError(null);
    setOk(false);
    const allowed = yt.apiKey ? await requestOrigin(YT_BASE) : true;
    setGranted(await hasOrigin(YT_BASE));
    await saveIntegrations({ ...saved, youtube: yt });
    toast(allowed ? t('conn.saved') : t('conn.savedNoPermission'));
  };

  const test = async () => {
    setError(null);
    setOk(false);
    setTesting(true);
    try {
      await requestOrigin(YT_BASE);
      setGranted(await hasOrigin(YT_BASE));
      if (dirty) await saveIntegrations({ ...saved, youtube: yt });
      await videoCategories();
      setOk(true);
    } catch (e) {
      setError(e);
    } finally {
      setTesting(false);
    }
  };

  const num = new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US');
  const hasKey = !!saved.youtube.apiKey;
  return (
    <Card
      data-testid="yt-settings"
      aria-labelledby="yt-h"
      title={
        <span className="row" style={{ gap: 12 }}>
          <span className="core-section-icon" aria-hidden="true">
            <Icon name="key" />
          </span>
          <span id="yt-h">{t('conn.ytHeading')}</span>
        </span>
      }
      actions={<StatusPill on={hasKey ? (granted === false ? 'warn' : true) : false}>{hasKey ? (granted === false ? t('core.conn.needsAllow') : t('conn.on')) : t('conn.off')}</StatusPill>}
    >
      <p className="small muted">{t('conn.ytIntro')}</p>
      <Notice>{t('core.conn.ytOptional')}</Notice>
      <Field label={t('conn.apiKey')} help={t('conn.ytKeyHelp')}>
        {({ id, describedBy }) => <SecretInput id={id} describedBy={describedBy} value={yt.apiKey} onChange={(v) => setYt({ ...yt, apiKey: v })} />}
      </Field>
      <div className="grid-3">
        <Field label={t('conn.region')} help={t('conn.regionHelp')}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              className="input ltr"
              dir="ltr"
              maxLength={2}
              value={yt.region}
              onChange={(e) => setYt({ ...yt, region: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })}
            />
          )}
        </Field>
        <Field label={t('conn.searchLanguage')}>
          {({ id }) => (
            <select id={id} className="select" value={yt.language} onChange={(e) => setYt({ ...yt, language: e.target.value })}>
              <option value="fa">{t('lang.fa')}</option>
              <option value="en">{t('lang.en')}</option>
              <option value="ar">العربية</option>
              <option value="tr">Türkçe</option>
              <option value="de">Deutsch</option>
            </select>
          )}
        </Field>
        <Field label={t('conn.dailyCap')} help={t('core.conn.dailyCapHelp')}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              className="input"
              type="number"
              min={0}
              step={500}
              value={yt.dailyUnitCap}
              onChange={(e) => setYt({ ...yt, dailyUnitCap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            />
          )}
        </Field>
        <Field label={t('conn.dailySearchCap')} help={t('conn.dailySearchCapHelp')}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              className="input"
              type="number"
              min={0}
              step={10}
              value={yt.dailySearchCap}
              onChange={(e) => setYt({ ...yt, dailySearchCap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            />
          )}
        </Field>
      </div>
      <p className="xsmall faint" data-testid="yt-usage">
        {t('conn.ytUsage', { n: num.format(usage.ytUnits), cap: saved.youtube.dailyUnitCap ? num.format(saved.youtube.dailyUnitCap) : '∞' })}
      </p>
      <p className="xsmall faint">{t('conn.keyReadOnly')}</p>
      {granted === false && hasKey && (
        <Notice tone="warning">
          <p>{t('conn.ytKeyNoPermission')}</p>
          <div>
            <Button
              size="s"
              variant="primary"
              data-testid="yt-allow"
              onClick={async () => {
                const ok = await requestOrigin(YT_BASE);
                setGranted(await hasOrigin(YT_BASE));
                if (ok) toast(t('conn.allowed'));
              }}
            >
              {t('conn.allowAccess')}
            </Button>
          </div>
        </Notice>
      )}
      <div className="row">
        <Button variant="primary" onClick={() => void save()} disabled={!dirty && granted !== false}>
          {t('conn.saveAndAllow')}
        </Button>
        <Button onClick={() => void test()} disabled={!yt.apiKey || testing}>
          <Icon name="pulse" />
          {testing ? t('conn.testing') : t('conn.test')}
        </Button>
        <Button
          variant="ghost"
          onClick={async () => {
            await cacheClear();
            toast(t('conn.cacheCleared'));
          }}
        >
          <Icon name="refresh" />
          {t('conn.clearCache')}
        </Button>
      </div>
      {ok && <Notice tone="success">{t('conn.ytOk')}</Notice>}
      <ErrorNotice error={error} />
    </Card>
  );
}

/** Sign-in server URL for persistent sign-in (D-020). The host permission is asked for on Save, from the click. */
function SignInServerBlock() {
  const { t } = useI18n();
  const toast = useToast();
  const server = useSignInServer();
  const [url, setUrl] = useState('');
  const [granted, setGranted] = useState<boolean | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (server.loaded) setUrl(server.url);
  }, [server.loaded, server.url]);
  useEffect(() => {
    if (server.url) void hasOrigin(server.url).then(setGranted);
    else setGranted(null);
  }, [server.url]);
  const clean = normalizeServerUrl(url);
  const dirty = (clean ?? url.trim()) !== server.url;
  const save = async () => {
    setError(null);
    if (!clean) return;
    // Permission first: the browser only shows its prompt during the click.
    const allowed = await requestOrigin(clean);
    try {
      await saveSignInServer(clean);
    } catch (e) {
      setError(e);
      return;
    }
    setGranted(allowed);
    toast(allowed ? t('signin.saved') : t('signin.savedNoPermission'));
  };
  const turnOff = async () => {
    setError(null);
    await saveSignInServer('');
    setUrl('');
    toast(t('signin.turnedOff'));
  };
  const help = url.trim() && !clean ? t('signin.urlInvalid') : clean && !isSupabaseFunctionUrl(clean) ? t('signin.urlNotSupabase') : t('signin.urlHelp');
  return (
    <div className="stack-s" data-testid="signin-server">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{t('signin.heading')}</strong>
        <StatusPill on={server.url ? (granted === false ? 'warn' : true) : false}>{server.url ? (granted === false ? t('core.conn.needsAllow') : t('conn.on')) : t('conn.off')}</StatusPill>
      </div>
      <p className="small muted">{t('signin.intro')}</p>
      <Field label={t('signin.urlLabel')} help={help}>
        {({ id, describedBy }) => (
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={url.trim() && !clean ? true : undefined}
            className="input ltr"
            dir="ltr"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://<project>.supabase.co/functions/v1/google-token"
            value={url}
            onChange={(e) => setUrl(e.target.value.trim())}
            data-testid="signin-server-url"
          />
        )}
      </Field>
      {server.url && granted === false && <Notice tone="warning">{t('signin.savedNoPermission')}</Notice>}
      <div className="row">
        <Button variant="primary" size="s" disabled={!clean || (!dirty && granted !== false)} onClick={() => void save()} data-testid="signin-server-save">
          {t('signin.save')}
        </Button>
        {server.url && (
          <Button size="s" variant="ghost" onClick={() => void turnOff()}>
            {t('signin.turnOff')}
          </Button>
        )}
      </div>
      <ErrorNotice error={error} />
      <details className="disclosure">
        <summary className="small">{t('signin.guideSummary')}</summary>
        <p className="small muted">{t('signin.guide')}</p>
      </details>
    </div>
  );
}

/** "Stays signed in" / "Click Reconnect once" / "Needs a click after a browser restart", plus the last renewal error. */
function ChannelSignInState({ hasRefresh, serverOn, st }: { hasRefresh: boolean; serverOn: boolean; st?: ChannelAuth }) {
  const { t, lang } = useI18n();
  const persistent = hasRefresh && serverOn;
  const label = persistent ? t('signin.state.persistent') : serverOn ? t('signin.state.upgrade') : t('signin.state.session');
  const when = st?.at ? new Date(st.at) : null;
  const time = when && !Number.isNaN(when.getTime()) ? new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', { hour: '2-digit', minute: '2-digit' }).format(when) : '';
  return (
    <span className="stack-s" style={{ gap: 2 }}>
      {!st?.reconnect && (
        <span className="xsmall" data-testid="signin-state" data-persistent={String(persistent)}>
          <StatusPill on={persistent ? true : 'warn'}>{label}</StatusPill>
        </span>
      )}
      {st?.code && (
        <span className="xsmall muted" data-testid="signin-last-error">
          {t('signin.lastError')} <bdi dir="ltr">{st.code}</bdi>
          {time && (
            <>
              {' · '}
              <bdi>{time}</bdi>
            </>
          )}
        </span>
      )}
    </span>
  );
}

function GoogleSection() {
  const { t } = useI18n();
  const toast = useToast();
  const g = useGoogle();
  const status = useAuthStatus();
  const server = useSignInServer();
  const refreshIds = useRefreshIds();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const connect = async () => {
    setError(null);
    setBusy(true);
    try {
      const ch = await signIn();
      toast(t('auth.connected', { name: ch.title }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const n = g.channels.length;
  const needN = g.channels.filter((c) => status[c.channelId]?.reconnect).length;
  // "Reconnect all": channels Google asked about, plus (with a sign-in server) channels without a refresh token yet.
  const toReconnect = g.channels.filter((c) => status[c.channelId]?.reconnect || (!!server.url && !refreshIds.includes(c.channelId))).map((c) => c.channelId);
  return (
    <Card
      data-testid="google-settings"
      aria-labelledby="g-h"
      title={
        <span className="row" style={{ gap: 12 }}>
          <span className="core-section-icon" aria-hidden="true">
            <Icon name="users" />
          </span>
          <span id="g-h">{t('settings.youtube')}</span>
        </span>
      }
      actions={
        <StatusPill on={n > 0 ? (needN ? 'warn' : true) : false}>{n ? (needN ? t('auth.needsReconnect') : t('core.conn.channelsN', { n })) : t('core.conn.signedOut')}</StatusPill>
      }
    >
      <p className="small muted">{t('core.conn.googleIntro')}</p>
      {n > 0 && <p className="xsmall faint">{t('auth.keepAlive')}</p>}
      {n > 0 && (
        <div className="stack-s">
          {g.channels.map((c) => {
            const active = c.channelId === g.activeChannelId;
            return (
              <div key={c.channelId} className="core-account" data-active={active ? 'true' : undefined}>
                <Avatar src={c.thumbnail} name={c.title} />
                <div className="stack-s grow" style={{ gap: 0 }}>
                  <strong className="truncate" dir="auto">
                    {c.title}
                  </strong>
                  <span className="small muted ltr truncate">{c.handle}</span>
                  {status[c.channelId]?.reconnect && <span className="small">{t('auth.needsReconnectHelp')}</span>}
                  <ChannelSignInState hasRefresh={refreshIds.includes(c.channelId)} serverOn={!!server.url} st={status[c.channelId]} />
                </div>
                {toReconnect.includes(c.channelId) && <ReconnectButton channelId={c.channelId} primary={!!status[c.channelId]?.reconnect} />}
                {active ? (
                  <span className="badge badge-accent">{t('auth.active')}</span>
                ) : (
                  <Button size="s" onClick={() => void setActiveChannel(c.channelId)}>
                    {t('auth.makeActive')}
                  </Button>
                )}
                <ConfirmButton
                  size="s"
                  label={t('auth.signOut')}
                  question={t('auth.signOutConfirm', { name: c.title })}
                  confirmLabel={t('auth.signOut')}
                  onConfirm={() => signOut(c.channelId)}
                />
              </div>
            );
          })}
        </div>
      )}
      <div className="row">
        <Button variant={toReconnect.length ? undefined : 'primary'} disabled={busy} onClick={() => void connect()} data-testid="google-signin">
          <Icon name={n ? 'plus' : 'lock'} />
          {busy ? t('auth.signingIn') : n ? t('auth.addChannel') : t('auth.signIn')}
        </Button>
        {toReconnect.length > 1 && <ReconnectAllButton channelIds={toReconnect} />}
      </div>
      <ErrorNotice error={error} />
      <SignInServerBlock />
      <details className="disclosure">
        <summary className="small">{t('core.conn.howSignIn')}</summary>
        <div className="stack-s small muted">
          <p>{t('auth.intro')}</p>
          <p>{t('auth.multiHelp')}</p>
          <p>{t('auth.writesNote')}</p>
        </div>
      </details>
    </Card>
  );
}

export function ConnectionsSettings() {
  return (
    <div className="stack">
      <UsageSummary />
      <GoogleSection />
      <YouTubeSection />
      <AiSection />
    </div>
  );
}
