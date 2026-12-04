import { useCallback, useEffect, useRef, useState } from 'react'
import { formatNumber } from '../format'
import { currentLocale, format, t } from '../i18n'
import { invoke } from '../ipc'
import { bridgeEvent } from '../windowEvents'
import { SettingsSection } from './controls'
import { ProductMark } from '../icons/ProductMark'

type Status =
  | null
  | { kind: 'unavailable' }
  | { kind: 'idle'; listing: string | null }
  | { kind: 'offer'; revision: string; books: { id: string; name: string }[] }
  | {
      kind: 'bound' | 'pairing' | 'revoking'
      revision: string
      notebook: string
      waiting?: number
      failed?: boolean
    }

export function GrokSection({ onReviewAccess }: { onReviewAccess: () => void }) {
  const [status, setStatus] = useState<Status>(null)
  const [choice, setChoice] = useState<{ revision: string; id: string }>()
  const [busy, setBusy] = useState(false)
  const [statusFailed, setStatusFailed] = useState(false)
  const [actionFailed, setActionFailed] = useState(false)
  const failed = statusFailed || actionFailed
  const request = useRef(0)
  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const answer = await invoke<Status>('grok_status')
      if (request.current === id) {
        setStatus(answer)
        setStatusFailed(false)
      }
    } catch {
      if (request.current === id) setStatusFailed(true)
    }
  }, [])
  useEffect(() => {
    const invalidate = () => {
      request.current++
    }
    const events = bridgeEvent(
      { event: 'devot://grok-changed', pageEvent: 'devot:grok-changed', here: true },
      refresh,
    )
    void events.ready.then(
      () => {
        if (!events.stopped()) void refresh()
      },
      () => {
        if (!events.stopped()) setStatusFailed(true)
      },
    )
    window.addEventListener('focus', refresh)
    return () => {
      invalidate()
      events.stop()
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  const act = async (cmd: string, args: Record<string, unknown>) => {
    setBusy(true)
    setActionFailed(false)
    try {
      await invoke(cmd, args)
    } catch {
      setActionFailed(true)
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  if (!status && !failed) return null
  const book =
    status?.kind === 'offer'
      ? choice?.revision === status.revision && status.books.some((b) => b.id === choice.id)
        ? choice.id
        : undefined
      : undefined
  return (
    <SettingsSection title="integrations.grok" titleHidden>
      <div className="setting setting-stacked">
        <span className="setting-label connector-name">
          <ProductMark name="grok" />
          {t('integrations.grok')}
        </span>
        {status?.kind === 'offer' ? (
          <>
            <p className="setting-description">{t('integrations.grokConsent')}</p>
            {status.books.length ? (
              <label>
                {t('integrations.grokBook')}{' '}
                <select
                  value={book ?? ''}
                  disabled={busy}
                  onChange={(e) => setChoice({ revision: status.revision, id: e.target.value })}
                >
                  <option value="" disabled>
                    {t('integrations.grokChoose')}
                  </option>
                  {status.books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                {t('integrations.grokPrerequisite')}{' '}
                <button type="button" className="settings-pane-link" onClick={onReviewAccess}>
                  {t('integrations.reviewAccess')}
                </button>
              </p>
            )}
            <div className="settings-buttons">
              <button
                type="button"
                className="button"
                disabled={busy || !book}
                onClick={() =>
                  void act('grok_consent', { revision: status.revision, notebook: book })
                }
              >
                {t('integrations.grokAllow')}
              </button>
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() =>
                  void act('grok_consent', { revision: status.revision, notebook: null })
                }
              >
                {t('integrations.cancel')}
              </button>
            </div>
          </>
        ) : status?.kind === 'bound' || status?.kind === 'pairing' ? (
          <>
            <span className="setting-description">
              {status.kind === 'pairing'
                ? t('integrations.grokPairing')
                : format(t('integrations.grokConnected'), { book: status.notebook })}
            </span>
            {status.kind === 'bound' && status.waiting ? (
              <span className="setting-description">
                {format(
                  t(
                    status.waiting === 1
                      ? 'integrations.grokWaitingOne'
                      : 'integrations.grokWaitingOther',
                  ),
                  { count: formatNumber(status.waiting, currentLocale()) },
                )}
              </span>
            ) : null}
            {status.kind === 'bound' && status.failed ? (
              <span className="setting-description">{t('integrations.grokUnsaved')}</span>
            ) : null}
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void act('grok_disconnect', { revision: status.revision })}
            >
              {t('integrations.disconnect')}
            </button>
          </>
        ) : status?.kind === 'revoking' ? (
          <span role="status">{t('integrations.grokRevoking')}</span>
        ) : status?.kind === 'unavailable' ? (
          <span className="setting-description">{t('integrations.grokUnavailable')}</span>
        ) : status?.kind === 'idle' ? (
          <>
            <span className="setting-description">{t('integrations.grokIdle')}</span>
            {status.listing ? (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => void act('open_external', { url: status.listing })}
              >
                {t('integrations.grokListing')}
              </button>
            ) : null}
          </>
        ) : null}
        {failed ? (
          <p role="alert" className="settings-error">
            {t('integrations.grokFailed')}
          </p>
        ) : null}
      </div>
    </SettingsSection>
  )
}
