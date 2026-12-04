import { useEffect, useId, useRef, useState } from 'react'
import { errorCode } from '../../../core/errors'
import { Chevron } from '../Chevron'
import { writeClipboardText } from '../clipboard'
import { format, t, type MessageKey } from '../i18n'
import { SettingsSection } from './controls'
import { HttpApiSection } from './HttpApiSection'
import { McpAccessSection } from './McpAccessSection'
import { GrokSection } from './GrokSection'
import { ProductMark } from '../icons/ProductMark'
import { showPane } from './panes'
import { focusSetting } from './searchNavigation'
import { openNotebookPicker } from './notebookPicker'
import {
  claudeCodeCommand,
  agyCommand,
  clientStateLog,
  codexConfig,
  mcpServersJson,
  NO_MCP_SETUP,
  type McpClient,
  type McpAccess as McpAccessView,
  type McpClientStatus,
  type McpConnectionState,
  type McpSetup,
} from './mcpConfigs'
import {
  aiAccessSummary,
  connectMcpClient,
  disconnectMcpClient,
  mcpSetup,
  openMcpExtension,
  type AiAccessSummary,
} from './window'
import { failureText, logFailure } from '../failure'
import { useModalDialog } from '../modalDialog'

const CLIENTS: readonly {
  id: string
  connects?: McpClient
  title: MessageKey
  where: MessageKey
  text: (setup: McpSetup) => string
}[] = [
  {
    id: 'claude-code',
    connects: 'claudeCode',
    title: 'integrations.claudeCode',
    where: 'integrations.claudeCodeHint',
    text: claudeCodeCommand,
  },
  {
    id: 'codex',
    connects: 'codex',
    title: 'integrations.codex',
    where: 'integrations.codexHint',
    text: codexConfig,
  },
  {
    id: 'claude-desktop',
    connects: 'claudeDesktop',
    title: 'integrations.claudeDesktop',
    where: 'integrations.claudeDesktopHint',
    text: mcpServersJson,
  },
  {
    id: 'antigravity',
    connects: 'antigravity',
    title: 'integrations.antigravity',
    where: 'integrations.agyHint',
    text: agyCommand,
  },
  {
    id: 'json',
    title: 'integrations.json',
    where: 'integrations.jsonHint',
    text: mcpServersJson,
  },
]

const STATE_TEXT: Readonly<Record<McpConnectionState, MessageKey>> = {
  notInstalled: 'integrations.agyMissing',
  disabled: 'integrations.agyDisabled',
  notConnected: 'integrations.stateNotConnected',
  connected: 'integrations.stateConnected',
  stale: 'integrations.stateStale',
  other: 'integrations.stateOther',
  unreadable: 'integrations.stateUnreadable',
}

/** The primary change a row offers in each state; none for a file Devot leaves alone. */
const CONNECT_LABEL: Readonly<Record<McpConnectionState, MessageKey | null>> = {
  notInstalled: null,
  disabled: 'integrations.reconnect',
  notConnected: 'integrations.connect',
  connected: null,
  stale: 'integrations.reconnect',
  other: 'integrations.replace',
  unreadable: null,
}

/** Every configuration to copy, folded away under one disclosure at the end of the Clients card. */
function HandSetup(props: {
  setup: McpSetup
  copy: (title: MessageKey, text: string) => void
  /**
   * Claude Desktop's other way in: Devot's extension bundle, opened in Claude Desktop.
   * Opening it turns on Allow AI Tools, so it is offered only while Claude Desktop is not connected.
   */
  installExtension: { disabled: boolean; open: () => void } | null
}) {
  const ids = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className="setting setting-stacked hand-setup">
      <button
        type="button"
        className="hand-setup-toggle"
        aria-expanded={open}
        aria-controls={`${ids}-configs`}
        onClick={() => setOpen((shown) => !shown)}
      >
        <Chevron open={open} closed="right" />
        <span>{t('integrations.byHand')}</span>
      </button>
      {open ? (
        <div id={`${ids}-configs`} className="hand-setup-configs">
          {CLIENTS.map((client) => {
            const text = client.text(props.setup)
            const hint = `${ids}-${client.id}-hint`
            return (
              <div key={client.id} className="hand-setup-config">
                <span className="setting-label">{t(client.title)}</span>
                <span id={hint} className="setting-description">
                  {t(client.where)}
                </span>
                <pre className="integration-config">
                  <code>{text}</code>
                </pre>
                <div className="settings-buttons">
                  <button
                    type="button"
                    className="button"
                    aria-label={format(t('integrations.copyLabel'), { client: t(client.title) })}
                    aria-describedby={hint}
                    onClick={() => props.copy(client.title, text)}
                  >
                    {t('integrations.copy')}
                  </button>
                  {client.id === 'claude-desktop' && props.installExtension ? (
                    <button
                      type="button"
                      className="button"
                      disabled={props.installExtension.disabled}
                      aria-describedby={hint}
                      onClick={props.installExtension.open}
                    >
                      {t('integrations.installExtension')}
                    </button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

type Pending = { action: 'connect' | 'disconnect'; title: MessageKey; status: McpClientStatus }

const ACCESS_OFF: McpAccessView = {
  enabled: false,
  scope: 'readWrite',
  backgroundStart: false,
  reachable: false,
  problem: null,
}

/** Shows the exact text and file before anything is written; nothing changes until confirmed. */
function ConfirmChange(props: {
  pending: Pending
  access: McpAccessView
  onCancel: () => void
  onConfirm: () => void
}) {
  const { action, title, status } = props.pending
  const dialog = useModalDialog({ onCancel: props.onCancel })
  const client = t(title)
  const connecting = action === 'connect'
  const message = connecting ? 'integrations.confirmConnect' : 'integrations.confirmDisconnect'
  const cli = status.via !== 'file'
  const detail =
    status.via === 'agyCli'
      ? connecting
        ? 'integrations.agyConfirm'
        : 'integrations.agyRemove'
      : cli
        ? connecting
          ? 'integrations.confirmCliConnectDetail'
          : 'integrations.confirmCliDisconnectDetail'
        : !connecting
          ? 'integrations.confirmDisconnectDetail'
          : status.missing
            ? 'integrations.confirmCreateDetail'
            : 'integrations.confirmConnectDetail'
  return (
    <dialog
      {...dialog}
      className="confirm integration-confirm"
      aria-labelledby="integration-confirm-title"
      aria-describedby="integration-confirm-detail"
    >
      <p id="integration-confirm-title" className="confirm-message">
        {format(t(message), { client })}
      </p>
      <p id="integration-confirm-detail" className="confirm-detail">
        {format(t(detail), { path: status.path, backup: status.backup })}
      </p>
      {connecting && status.preview !== null ? (
        <pre className="integration-config">
          <code>{status.preview}</code>
        </pre>
      ) : null}
      {cli ? null : (
        <p className="confirm-detail">{format(t('integrations.confirmRunning'), { client })}</p>
      )}
      {connecting && !props.access.enabled ? (
        <p className="confirm-detail">{t('integrations.confirmAccessOn')}</p>
      ) : null}
      {connecting ? (
        <p className="confirm-detail">{format(t('integrations.confirmProcess'), { client })}</p>
      ) : null}
      {connecting && props.access.backgroundStart ? (
        <p className="confirm-detail">{format(t('integrations.confirmBackground'), { client })}</p>
      ) : null}
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.onCancel} autoFocus>
          {t('integrations.cancel')}
        </button>
        <button type="button" className="button button-default" onClick={props.onConfirm}>
          {t(connecting ? 'integrations.connect' : 'integrations.disconnect')}
        </button>
      </div>
    </dialog>
  )
}

export function IntegrationsSection() {
  const section = useRef<HTMLElement>(null)
  // Undefined until Rust answers; the configs show only then.
  const [setup, setSetup] = useState<McpSetup>()
  const [setupError, setSetupError] = useState<string>()
  const [copyError, setCopyError] = useState<string>()
  const [changeError, setChangeError] = useState<string>()
  const [extensionError, setExtensionError] = useState<string>()
  const [announcement, setAnnouncement] = useState('')
  const [summary, setSummary] = useState<AiAccessSummary>()
  const [pending, setPending] = useState<Pending>()
  const [busy, setBusy] = useState(false)
  const [setupVersion, setSetupVersion] = useState(0)
  const [access, setAccess] = useState<McpAccessView>(ACCESS_OFF)
  // Connecting turns access on in Rust: the section reads it again.
  const [accessChanged, setAccessChanged] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => {
      aiAccessSummary().then(
        (found) => {
          if (!live) return
          setSummary(found)
        },
        (e: unknown) => {
          if (live) console.warn('W_AI_ACCESS_SUMMARY_FAILED', errorCode(e))
        },
      )
    }
    load()
    // Notebooks may be allowed while the pane is open (from the main window).
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [])

  const logClientStates = useRef(clientStateLog())
  useEffect(() => {
    if (setup) logClientStates.current(setup.clients)
  }, [setup])

  useEffect(() => {
    let live = true
    const load = () => {
      mcpSetup().then(
        (found) => {
          if (!live) return
          setSetup(found)
          setSetupError(undefined)
        },
        (e: unknown) => {
          if (!live) return
          // The configs still help, with the path an installed app has.
          setSetupError(logFailure(errorCode(e), 'W_INTEGRATIONS_FAILED'))
          setSetup(NO_MCP_SETUP)
        },
      )
    }
    load()
    // A client's file may change while the pane is in the background.
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each new setupVersion reads the clients' files again.
  }, [setupVersion])

  const copy = (title: MessageKey, text: string) => {
    setAnnouncement('')
    writeClipboardText(text).then(
      () => {
        setCopyError(undefined)
        setAnnouncement(format(t('integrations.copied'), { client: t(title) }))
      },
      (e: unknown) => setCopyError(logFailure(errorCode(e), 'W_INTEGRATIONS_FAILED')),
    )
  }

  const change = ({ action, title, status }: Pending) => {
    setPending(undefined)
    setBusy(true)
    setAnnouncement('')
    const run = action === 'connect' ? connectMcpClient : disconnectMcpClient
    run(status.client, status.revision)
      .then(
        (updated) => {
          setChangeError(undefined)
          setSetup(
            (known) =>
              known && {
                ...known,
                clients: known.clients.map((c) => (c.client === updated.client ? updated : c)),
              },
          )
          const done =
            action === 'connect'
              ? updated.via !== 'file'
                ? 'integrations.connectedCli'
                : 'integrations.connected'
              : 'integrations.disconnected'
          setAnnouncement(format(t(done), { client: t(title) }))
          if (action === 'connect') setAccessChanged((n) => n + 1)
        },
        (e: unknown) => {
          setChangeError(logFailure(errorCode(e), 'W_INTEGRATIONS_FAILED'))
          // The file may have changed meanwhile: show it as it is now before another try.
          setSetupVersion((n) => n + 1)
        },
      )
      .finally(() => setBusy(false))
  }

  const openExtension = () => {
    setBusy(true)
    setAnnouncement('')
    openMcpExtension()
      .then(
        () => {
          setExtensionError(undefined)
          setAnnouncement(t('integrations.extensionOpened'))
          setAccessChanged((n) => n + 1)
        },
        (e: unknown) => setExtensionError(logFailure(errorCode(e), 'W_INTEGRATIONS_FAILED')),
      )
      .finally(() => setBusy(false))
  }

  const errors = [
    setupError && failureText('integrations.setupFailed', setupError),
    copyError && failureText('integrations.copyFailed', copyError),
    changeError && failureText('integrations.changeFailed', changeError),
    extensionError && failureText('integrations.extensionFailed', extensionError),
  ].filter(Boolean)

  const canWrite = setup !== undefined && setup.command !== null && !setup.temporary

  const row = (client: (typeof CLIENTS)[number]) => {
    const status = setup?.clients.find((found) => found.client === client.connects)
    if (!status) return null
    const name = t(client.title)
    const primary = CONNECT_LABEL[status.state]
    const connected =
      status.state !== 'notConnected' &&
      status.state !== 'unreadable' &&
      status.state !== 'notInstalled'
    const label = (action: MessageKey) =>
      format(t('integrations.changeLabel'), { action: t(action), client: name })
    return (
      <div
        key={client.id}
        className="setting client-row"
        role="group"
        aria-label={name}
        data-setting={client.title}
      >
        <div className="setting-text">
          <span className="setting-label connector-name">
            <ProductMark name={status.client === 'claudeDesktop' ? 'claude' : status.client} />
            {name}
          </span>
          <span className="setting-description client-state">
            <span className="client-state-dot" data-state={status.state} aria-hidden="true" />
            {t(STATE_TEXT[status.state])}
          </span>
        </div>
        <div className="setting-control">
          <div className="settings-buttons">
            {primary ? (
              <button
                type="button"
                className="button"
                disabled={!canWrite || busy || status.preview === null}
                aria-label={label(primary)}
                onClick={() => setPending({ action: 'connect', title: client.title, status })}
              >
                {t(primary)}
              </button>
            ) : null}
            {connected ? (
              <button
                type="button"
                className="button"
                disabled={busy}
                aria-label={label('integrations.disconnect')}
                onClick={() => setPending({ action: 'disconnect', title: client.title, status })}
              >
                {t('integrations.disconnect')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  return (
    <section ref={section} className="settings-section" aria-labelledby="integrations-title">
      <h2 id="integrations-title" className="visually-hidden">
        {t('integrations.title')}
      </h2>
      <p>
        {t('integrations.detail')}{' '}
        <button type="button" className="settings-pane-link" onClick={() => showPane('ai')}>
          {t('integrations.openWriting')}
        </button>
      </p>
      {errors.map((text) => (
        <p key={text} role="alert" className="settings-error">
          {text}
        </p>
      ))}
      <GrokSection
        key={`${access.enabled}:${access.scope}:${summary?.allowed}`}
        onReviewAccess={() => {
          const key = !access.enabled
            ? 'mcpAccess.enabled'
            : access.scope === 'read'
              ? 'mcpAccess.scope'
              : 'mcpAccess.notebooks'
          if (section.current) focusSetting(section.current, t(key), key)
        }}
      />
      {setup ? (
        <SettingsSection
          title="integrations.clientsTitle"
          footnote={setup.temporary ? t('integrations.temporary') : t('integrations.clientsHint')}
        >
          {CLIENTS.map(row)}
          <HandSetup
            setup={setup}
            copy={copy}
            installExtension={
              setup.clients.some(
                (status) => status.client === 'claudeDesktop' && status.state === 'notConnected',
              )
                ? { disabled: !canWrite || busy, open: openExtension }
                : null
            }
          />
          {summary?.allowed === 0 &&
          summary.notebooks > 0 &&
          setup.clients.some((client) => client.state === 'connected') ? (
            <div className="setting">
              <span className="setting-description">{t('integrations.configuredNoBooks')}</span>
              <button type="button" className="button" onClick={openNotebookPicker}>
                {t('integrations.chooseShared')}
              </button>
            </div>
          ) : null}
          <p
            className={announcement ? 'setting settings-note' : 'visually-hidden'}
            role="status"
            aria-live="polite"
          >
            {announcement}
          </p>
        </SettingsSection>
      ) : null}
      <McpAccessSection
        changed={accessChanged}
        onChange={setAccess}
        summary={summary}
        onChooseNotebooks={openNotebookPicker}
      />
      <HttpApiSection />
      {pending ? (
        <ConfirmChange
          pending={pending}
          access={access}
          onCancel={() => setPending(undefined)}
          onConfirm={() => change(pending)}
        />
      ) : null}
    </section>
  )
}
