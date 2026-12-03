#![cfg_attr(
    mobile,
    expect(
        dead_code,
        reason = "desktop-only commands leave their helpers unused on a phone"
    )
)]

mod ai;
mod app_language;
mod app_store;
mod atomic_file;
#[cfg(desktop)]
mod background;
mod backups;
#[cfg(test)]
#[path = "../build_env.rs"]
mod build_env;
mod capture_link;
mod cli;
mod cli_append;
mod cli_export;
#[cfg(desktop)]
mod cli_tool;
mod commands;
mod crash;
#[doc(hidden)]
pub mod crash_reporter;
mod crash_scrub;
mod data_folder;
mod deep_link;
mod diagnostics;
mod distribution;
mod editor_settings;
mod exit;
mod export;
mod external;
mod fonts;
#[cfg(desktop)]
mod format_menu;
#[cfg(target_os = "macos")]
mod grok;
#[cfg(any(target_os = "macos", test))]
mod grok_seal;
mod hash;
#[cfg(desktop)]
mod http_api;
mod image_text;
mod import;
mod keyboard_shortcuts;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod keychain;
mod licence;
mod link_info;
mod locks;
mod logs;
mod main_windows;
#[cfg(desktop)]
mod mcp_bridge;
#[cfg(desktop)]
mod mcp_clients;
#[cfg(desktop)]
mod menu;
#[cfg(desktop)]
mod menu_bar;
mod mirror;
#[doc(hidden)]
pub mod native;
mod navigation;
mod net;
mod note_relay;
mod note_window;
pub mod page_setup;
mod pending;
mod plugins;
#[cfg(desktop)]
mod revise_session;
#[cfg(any(target_os = "ios", test))]
mod screens;
mod semantic;
mod settings;
mod settings_file;
mod share;
mod single_instance;
mod startup;
mod storage;
mod strings;
mod sync;
mod task;
#[cfg(test)]
mod test_log;
mod time;
#[cfg(desktop)]
mod updates;
mod usage;
mod watch;
mod web_share;

use startup::StartupError;
use std::path::Path;
use tauri::{Emitter, Manager};

pub(crate) const MAIN_WINDOW: &str = "main";

pub fn crash_reporter_main() -> Option<i32> {
    crash::reporter_main(&std::env::args_os().collect::<Vec<_>>())
}

/// The `devot` command's exit status; `None` for a normal launch.
pub fn cli_main() -> Option<i32> {
    let args: Vec<_> = std::env::args_os().collect();
    let is_cli = args.get(1).is_some_and(|arg| arg == cli::FLAG);
    is_cli.then(|| cli::main(&args[2..]))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Sentry first, so its panic hook sees every panic; it sends only what the user chose to.
    let _crash_reporting = crash::init();
    let context = data_folder::context();
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(single_instance::init())
        .plugin(menu_bar::global_shortcut_plugin())
        .manage(background::Background::new(background::requested()))
        .manage(menu_bar::MenuBar::default())
        .manage(menu_bar::Captures::default())
        .manage(capture_link::Prefills::default());
    builder
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            native::symbol_png,
            native::system_accent,
            native::clipboard_write_text,
            native::clipboard_read_text,
            native::clipboard_write_secret,
            native::text_look_up,
            native::text_speak,
            native::editor_menu_popup,
            commands::notes::notes_list,
            commands::notes::note_get,
            commands::notes::note_open,
            commands::notes::notes_bodies,
            commands::notes::notes_heads,
            commands::notes::notes_summaries,
            commands::notes::note_put,
            commands::notes::note_put_meta,
            commands::notes::notes_search,
            commands::notes::note_backlinks,
            commands::notes::note_link_graph,
            commands::notes::notes_trash_list,
            commands::notes::note_purge,
            commands::notes::notes_purge,
            commands::revisions::revision_put,
            commands::revisions::revisions_list,
            commands::revisions::revision_get,
            commands::revisions::revisions_delete,
            commands::revisions::revisions_compactable,
            commands::revisions::revisions_compact,
            commands::revisions::revisions_last_compaction,
            commands::activity::activity_list,
            commands::activity::activity_notes_list,
            commands::authorship::agent_writes_list,
            commands::authorship::agent_writes_authored,
            commands::authorship::agent_writes_seen,
            commands::files::file_put,
            commands::files::files_copy,
            commands::images::image_copy,
            commands::images::image_save,
            commands::books::books_list,
            commands::books::book_put,
            commands::books::books_put,
            commands::books::book_is_live,
            commands::tags::tags_list,
            commands::tags::tag_put,
            commands::tags::tag_rename,
            commands::tags::note_tag_put,
            commands::tags::note_tag_get,
            commands::drawings::note_drawings_get,
            commands::drawings::note_drawings_put,
            commands::saved_searches::saved_searches_list,
            commands::saved_searches::saved_search_put,
            commands::welcome::welcome_seed,
            exit::app_exit_ready,
            exit::app_exit_cancel,
            external::open_external,
            ai::ai_generate,
            ai::ai_stream,
            ai::ai_stream_cancel,
            ai::ai_settings_get,
            ai::ai_settings_set,
            sync::commands::sync_get,
            sync::commands::sync_set,
            sync::commands::sync_vault_create,
            sync::commands::sync_vault_rotate,
            sync::commands::sync_vault_leave,
            sync::commands::sync_recovery_key,
            sync::commands::sync_recovery_saved,
            sync::commands::sync_pairing_open,
            sync::commands::sync_pairing_check,
            sync::commands::sync_pairing_cancel,
            sync::commands::sync_join_code,
            sync::commands::sync_join_recovery,
            sync::commands::sync_devices,
            sync::commands::sync_usage,
            sync::commands::sync_device_remove,
            sync::commands::sync_connect,
            sync::commands::sync_pull,
            sync::commands::sync_push,
            sync::commands::sync_push_many,
            sync::commands::sync_icloud_status,
            sync::commands::sync_icloud_use,
            sync::commands::sync_icloud_look,
            sync::commands::sync_icloud_join,
            sync::commands::sync_icloud_upload_again,
            sync::commands::sync_icloud_leave,
            sync::commands::sync_icloud_rotate,
            sync::commands::sync_icloud_storage,
            sync::commands::sync_disconnect,
            sync::commands::sync_status_report,
            commands::sync::sync_pending,
            commands::sync::sync_pending_count,
            commands::sync::sync_read,
            commands::sync::sync_entry_put,
            commands::sync::sync_state_get,
            commands::sync::sync_state_put,
            commands::sync::sync_reset,
            commands::sync::sync_note_purge,
            commands::sync::sync_purges_compact,
            commands::sync::sync_file_data,
            commands::sync::sync_file_put,
            commands::sync::sync_file_delete,
            ai::ai_key_set,
            ai::ai_key_clear,
            ai::ai_models,
            ai::ai_try,
            #[cfg(desktop)]
            ai::ai_cli_refresh,
            licence::licence_get,
            licence::licence_set,
            licence::licence_remove,
            licence::licence_refresh,
            licence::app_store::store_products,
            licence::app_store::store_purchase,
            licence::app_store::store_restore,
            licence::app_store::store_mac_key,
            licence::app_store::store_refund,
            link_info::link_title,
            link_info::github_snippet,
            #[cfg(desktop)]
            format_menu::format_menu_set,
            logs::log_write,
            commands::search_index::search_index_rebuild,
            semantic::commands::semantic_search,
            semantic::commands::semantic_status,
            backups::backups_list,
            backups::backup_now,
            backups::backup_restore,
            backups::backup_restore_ready,
            import::import_read,
            import::import_attach,
            import::import_read_svg,
            import::import_finish,
            import::import_pick,
            export::export_begin,
            export::export_attach,
            export::export_write,
            export::export_finish,
            export::export_pdf,
            export::note_print,
            export::clipboard_write_html,
            web_share::web_share_status,
            web_share::web_share_publish,
            web_share::web_share_stop,
            usage::usage_record,
            usage::usage_list,
            usage::usage_clear,
            settings::settings_open_data_folder,
            settings::settings_show_backups,
            crash::crash_reports_get,
            crash::crash_reports_set,
            app_language::app_language_get,
            app_language::app_language_set,
            settings::settings_open_licence,
            #[cfg(desktop)]
            mcp_clients::settings_mcp_setup,
            #[cfg(target_os = "macos")]
            grok::grok_status,
            #[cfg(target_os = "macos")]
            grok::grok_consent,
            #[cfg(target_os = "macos")]
            grok::grok_disconnect,
            #[cfg(desktop)]
            mcp_clients::settings_mcp_connect,
            #[cfg(desktop)]
            mcp_clients::settings_mcp_disconnect,
            #[cfg(desktop)]
            mcp_clients::settings_mcp_open_extension,
            #[cfg(desktop)]
            revise_session::revise_session_find,
            #[cfg(desktop)]
            revise_session::revise_session_send,
            #[cfg(desktop)]
            background::background_state,
            #[cfg(desktop)]
            background::background_quit,
            #[cfg(desktop)]
            background::background_idle_answer,
            settings::settings_ai_access_summary,
            settings::ai_access_picker_open,
            settings::ai_access_picker_take,
            settings::ai_access_picker_closed,
            #[cfg(desktop)]
            cli_tool::cli_tool_status,
            #[cfg(desktop)]
            cli_tool::cli_tool_install,
            #[cfg(desktop)]
            cli_tool::cli_tool_uninstall,
            editor_settings::editor_settings_get,
            editor_settings::editor_settings_set,
            fonts::font_import,
            fonts::fonts_list,
            fonts::fonts_installed,
            fonts::font_read,
            #[cfg(desktop)]
            menu::sidebar_menu_set,
            #[cfg(desktop)]
            menu::command_menu_set,
            #[cfg(desktop)]
            menu_bar::quick_capture_save,
            #[cfg(desktop)]
            menu_bar::quick_capture_claim,
            #[cfg(desktop)]
            menu_bar::quick_capture_done,
            #[cfg(desktop)]
            menu_bar::quick_capture_close,
            #[cfg(desktop)]
            capture_link::quick_capture_prefill_take,
            #[cfg(desktop)]
            http_api::http_api_get,
            #[cfg(desktop)]
            http_api::http_api_set,
            #[cfg(desktop)]
            http_api::http_api_token_rotate,
            #[cfg(desktop)]
            http_api::http_api_token_reveal,
            #[cfg(desktop)]
            http_api::http_api_done,
            #[cfg(desktop)]
            http_api::http_api_listening,
            #[cfg(desktop)]
            http_api::mcp_access_get,
            #[cfg(desktop)]
            http_api::mcp_access_set,
            keyboard_shortcuts::keyboard_shortcuts_get,
            keyboard_shortcuts::keyboard_shortcuts_set,
            mirror::mirror_get,
            mirror::mirror_set,
            mirror::mirror_choose,
            mirror::mirror_confirm,
            mirror::mirror_open,
            mirror::mirror_check,
            mirror::mirror_apply,
            mirror::mirror_read,
            mirror::mirror_bodies,
            mirror::mirror_files,
            mirror::mirror_hashes,
            #[cfg(desktop)]
            updates::update_status,
            #[cfg(desktop)]
            updates::update_check,
            #[cfg(desktop)]
            updates::update_download,
            #[cfg(desktop)]
            updates::update_restart,
            deep_link::deep_link_take,
            share::phone_share,
            cli_append::cli_append_claim,
            cli_append::cli_append_done,
            cli_append::cli_append_take,
            note_relay::note_relay_send,
            #[cfg(desktop)]
            main_windows::main_window_new,
            main_windows::main_windows_changed,
            #[cfg(desktop)]
            note_window::note_window_open,
            #[cfg(desktop)]
            note_window::note_window_note,
            #[cfg(desktop)]
            note_window::note_window_close_ready,
            #[cfg(desktop)]
            note_window::note_window_close_cancel,
            plugins::plugins_list,
            plugins::plugin_install_pick,
            plugins::plugin_install_confirm,
            plugins::plugin_install_cancel,
            plugins::plugin_catalog,
            plugins::plugin_catalog_stage,
            plugins::plugin_offer_open,
            plugins::plugin_offer_take,
            plugins::plugin_themes,
            plugins::plugin_theme_choose,
            plugins::plugin_set_enabled,
            plugins::plugin_remove,
            plugins::plugin_import_pick,
            plugins::plugin_export_save,
            plugins::plugin_storage_get,
            plugins::plugin_storage_set,
            plugins::plugin_storage_delete,
            plugins::plugin_storage_keys,
            plugins::plugin_settings_get,
            plugins::plugin_settings_set,
            #[cfg(target_os = "ios")]
            screens::screens_post,
            #[cfg(target_os = "ios")]
            screens::screens_take,
        ])
        .register_asynchronous_uri_scheme_protocol("devot", |ctx, request, responder| {
            commands::files::serve(ctx.app_handle(), request, responder)
        })
        .register_asynchronous_uri_scheme_protocol(
            plugins::serve::SCHEME,
            |ctx, request, responder| plugins::serve::serve(ctx.app_handle(), request, responder),
        )
        // The folder panel for import; no window is granted its commands.
        .plugin(tauri_plugin_dialog::init())
        .manage(exit::ExitGate::default())
        .manage(native::PendingSecretClear::default())
        .manage(import::Imports::default())
        .manage(export::Exports::default())
        .manage(deep_link::DeepLinks::default())
        .manage(cli_append::Appends::default())
        .manage(main_windows::MainWindows::default())
        .manage(settings::AiAccessPicker::default())
        .on_page_load(|webview, payload| {
            deep_link::on_page_load(webview, payload);
            cli_append::on_page_load(webview, payload);
            import::on_page_load(webview, payload);
            #[cfg(target_os = "ios")]
            screens::on_page_load(webview, payload);
        })
        .on_window_event(|window, event| {
            exit::on_window_event(window, event);
            main_windows::on_window_event(window, event);
            #[cfg(desktop)]
            note_window::on_window_event(window, event);
            deep_link::on_window_event(window, event);
            cli_append::on_window_event(window, event);
            import::on_window_event(window, event);
            sync::on_window_event(window, event);
            #[cfg(desktop)]
            updates::on_window_event(window, event);
            #[cfg(target_os = "macos")]
            grok::on_window_event(window, event);
            #[cfg(desktop)]
            background::on_window_event(window, event);
        })
        .setup(|app| {
            // A launch that fails ends here, explained, never in a panic.
            let Ok(data_dir) = app.path().app_data_dir() else {
                startup::fail(&StartupError::new("E_DATA_FOLDER_UNKNOWN"), None)
            };
            logs::install(&data_dir.join(logs::DIR));
            let licence = match launch(app, &data_dir) {
                Ok(licence) => licence,
                Err(error) => startup::fail(&error, Some(&data_dir)),
            };
            deep_link::listen(app, &licence);
            let args: Vec<String> = std::env::args_os()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
            cli::receive_open(app.handle(), &args);
            Ok(())
        })
        .build(context)
        .expect("E_TAURI_BUILD")
        .run(|app, event| {
            exit::on_run_event(app, &event);
            #[cfg(desktop)]
            menu_bar::on_run_event(app, &event);
        });
}

/// Socket events go to the main window, whose core worker runs the engine; the snapshot to every
/// window, Settings among them.
fn sync_emitter(app: tauri::AppHandle) -> sync::service::Emit {
    std::sync::Arc::new(move |event, payload| {
        let sent = if event == sync::service::SOCKET_EVENT {
            app.emit_to(MAIN_WINDOW, event, payload)
        } else {
            app.emit(event, payload)
        };
        if sent.is_err() {
            log::warn!("W_SYNC_EMIT_FAILED");
        }
        #[cfg(target_os = "ios")]
        if let Some(notice) = screens::message::FromRust::after(event) {
            native::ios::screens_tell(notice);
        }
    })
}

/// The licence's state goes to every window; the main window's sync and AI follow it, and the
/// plugin menus enable or disable their imports.
fn licence_emitter(app: tauri::AppHandle) -> licence::Emit {
    std::sync::Arc::new(move |snapshot| {
        if app.emit(licence::CHANGED_EVENT, snapshot).is_err() {
            log::warn!("W_LICENCE_EMIT_FAILED");
        }
        #[cfg(target_os = "ios")]
        crate::native::ios::screens_tell(screens::message::FromRust::LicenceChanged);
        #[cfg(desktop)]
        crate::plugins::menu::refresh_on_main_thread(&app);
    })
}

/// Any failure has a code: `startup::fail` explains it and exits.
fn launch(
    app: &mut tauri::App,
    data_dir: &Path,
) -> Result<std::sync::Arc<licence::Licence>, StartupError> {
    // One Devot per data folder, for the life of the process.
    let (held, db) = startup::open_data(data_dir, crash::start_native)?;
    app.manage(held);
    // From here a bridge sees this Devot as running: a socket a crash left must already be gone.
    #[cfg(desktop)]
    if let Some(socket) = http_api::bridge_socket(&app.config().identifier) {
        http_api::server::remove_bridge_socket(&socket);
    }
    let db_path = data_dir.join(startup::DB_FILE);
    app.manage(db);
    app.manage(backups::Backups::new(data_dir, &db_path));
    // Usage events: a separate file, outside sync, backups and AI tools.
    app.manage(std::sync::Arc::new(usage::UsageLog::new(
        &data_dir.join(usage::FILE),
        usage::Limits::DEFAULT,
    )));
    // Editor settings: a small file, local to this device.
    let editor_settings =
        editor_settings::EditorSettingsStore::new(&data_dir.join(editor_settings::FILE));
    #[cfg(target_os = "macos")]
    let editor_settings = editor_settings.with_default_paper(native::macos::system_paper);
    let editor_settings = std::sync::Arc::new(editor_settings);
    app.manage(std::sync::Arc::clone(&editor_settings));
    let identifier = &app.config().identifier;
    let distribution = distribution::Distribution::this();
    let licence = licence::Licence::new(
        licence::PublicKeys::built_in(),
        std::sync::Arc::new(licence::Keychain::new(identifier, licence::LICENCE_ACCOUNT)),
        std::sync::Arc::new(licence::Keychain::new(identifier, licence::TRIAL_ACCOUNT)),
        data_dir,
        licence_emitter(app.handle().clone()),
    )
    .with_activation(
        std::sync::Arc::new(licence::Keychain::new(identifier, licence::DEVICE_ACCOUNT)),
        std::sync::Arc::new(licence::Keychain::new(
            identifier,
            licence::ACTIVATION_ACCOUNT,
        )),
        std::sync::Arc::new(|key, device, label| {
            licence::client::activate_from_site(key, device, label)
        }),
    );
    let licence = std::sync::Arc::new(match distribution {
        distribution::Distribution::Direct => licence,
        distribution::Distribution::AppStore => licence.with_app_store(
            std::sync::Arc::new(licence::Keychain::new(
                identifier,
                licence::APP_STORE_TRIAL_ACCOUNT,
            )),
            distribution.takes_licence_keys(),
        ),
    });
    app.manage(std::sync::Arc::clone(&licence));
    // StoreKit's listener starts here, before any window can buy (app_store::AppStore).
    let storefront = licence.sold_on_app_store().then(|| {
        std::sync::Arc::new(licence::app_store::Storefront::new(
            app_store::platform(),
            std::sync::Arc::clone(&licence),
            licence::app_store::Limits::DEFAULT,
        ))
    });
    if let Some(storefront) = &storefront {
        tauri::async_runtime::spawn(std::sync::Arc::clone(storefront).run());
    }
    app.manage(licence::app_store::Shop(storefront));
    // Every write of user content asks the licence first (docs/licensing.md, The app).
    let gate = licence::Gate::of(&licence);
    app.state::<storage::Db>()
        .guard(std::sync::Arc::new(move |what| gate.require_write(what)));
    licence::watch_trial(&licence);
    app.manage(std::sync::Arc::new(semantic::Semantic::start(
        app.state::<storage::Db>().inner().clone(),
        data_dir.join(semantic::FILE),
        semantic::system(),
        licence::Gate::of(&licence),
        semantic::Pace::default(),
    )));
    app.manage(image_text::ImageText::start(
        app.state::<storage::Db>().inner().clone(),
        image_text::system(),
        image_text::Pace::default(),
    ));
    let ai = ai::Ai::new(
        ai::settings::SettingsStore::new(&data_dir.join(ai::settings::FILE)),
        std::sync::Arc::new(ai::keychain::Keychain::new(&app.config().identifier)),
        licence::Gate::of(&licence),
    );
    #[cfg(desktop)]
    let ai = ai.with_local_cli();
    app.manage(std::sync::Arc::new(ai));
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let share_store = std::sync::Arc::new(web_share::Keychain::new(&app.config().identifier));
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    let share_store = std::sync::Arc::new(web_share::MemoryStore::default());
    app.manage(std::sync::Arc::new(web_share::WebShares::new(share_store)));
    let sync_service = std::sync::Arc::new(
        sync::service::SyncService::new(
            sync::settings::SettingsStore::new(&data_dir.join(sync::settings::FILE)),
            std::sync::Arc::new(sync::Keychain::for_app(&app.config().identifier)),
            sync_emitter(app.handle().clone()),
            licence::Gate::of(&licence),
        )
        .with_icloud(sync::cloudkit::platform())
        .with_handover(std::sync::Arc::new(sync::handover::platform())),
    );
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        let changed = std::sync::Arc::downgrade(&sync_service);
        let account = std::sync::Arc::downgrade(&sync_service);
        let app_handle = app.handle().clone();
        native::watch_icloud(
            Box::new(move || {
                if let Some(sync) = changed.upgrade() {
                    sync.icloud_changed();
                }
            }),
            Box::new(move || {
                if let Some(sync) = account.upgrade() {
                    sync.icloud_account_changed();
                }
                tauri::async_runtime::spawn(sync::commands::look_for_icloud_vault(
                    app_handle.clone(),
                ));
            }),
        );
    }
    app.manage(sync_service);
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    tauri::async_runtime::spawn(sync::commands::look_for_icloud_vault(app.handle().clone()));
    app.manage(std::sync::Arc::new(fonts::Fonts::new(data_dir)));
    let plugins = std::sync::Arc::new(plugins::Plugins::new(data_dir));
    plugins.sweep();
    app.manage(plugins);
    app.manage(std::sync::Arc::new(
        keyboard_shortcuts::KeyboardShortcutsStore::new(&data_dir.join(keyboard_shortcuts::FILE)),
    ));
    mirror::manage(app, data_dir);
    app.manage(note_window::NoteWindows::new(data_dir));
    let now = std::time::SystemTime::now();
    export::sweep_pdf_folders(&data_dir.join(export::PDF_DIR), now);
    if let Ok(caches) = app.path().app_cache_dir() {
        export::sweep_pdf_folders(&caches.join(export::PDF_DIR), now);
    }
    backups::start(app.handle());
    watch::start(app.handle());
    #[cfg(desktop)]
    install_desktop(app)?;
    #[cfg(desktop)]
    let stored = editor_settings
        .get()
        .unwrap_or_else(|_| editor_settings::Snapshot {
            revision: 0,
            settings: editor_settings::EditorSettings::default(),
        });
    #[cfg(desktop)]
    background::enter(app, stored.settings.menu_bar);
    main_windows::build(app.handle(), MAIN_WINDOW, None).map_err(StartupError::new)?;
    native::configure_main_window(app);
    #[cfg(target_os = "macos")]
    capture_link::receive_services(app.handle());
    #[cfg(desktop)]
    menu_bar::apply(app.handle(), stored.settings.menu_bar);
    #[cfg(desktop)]
    start_http_api(app, data_dir);
    #[cfg(target_os = "macos")]
    grok::install(app, data_dir);
    #[cfg(desktop)]
    updates::start(app.handle());
    #[cfg(mobile)]
    licence::schedule::start(app.handle());
    Ok(licence)
}

/// Listens when Settings turned it on; off the launch's thread, since it reads the keychain.
#[cfg(desktop)]
fn start_http_api(app: &mut tauri::App, data_dir: &Path) {
    let licence = app.state::<std::sync::Arc<licence::Licence>>();
    let api = std::sync::Arc::new(http_api::HttpApi::for_app(
        app.handle(),
        data_dir,
        &app.config().identifier,
        licence::Gate::of(&licence),
    ));
    app.manage(std::sync::Arc::clone(&api));
    api.stop_bridge();
    if std::thread::Builder::new()
        .name("http-api-start".into())
        .spawn(move || api.apply())
        .is_err()
    {
        log::warn!("W_HTTP_API_START_FAILED E_HTTP_API_THREAD_FAILED");
    }
}

#[cfg(desktop)]
fn install_desktop(app: &mut tauri::App) -> Result<(), StartupError> {
    // The updater, only with the public key the release workflow builds in.
    let with_updater = updates::configured(app.config().plugins.0.get("updater"))
        && app
            .handle()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .is_ok();
    let version = app.package_info().version.to_string();
    app.manage(updates::Updates::new(with_updater, version));
    menu::install(app).map_err(|_| StartupError::new("E_MENU_FAILED"))
}
