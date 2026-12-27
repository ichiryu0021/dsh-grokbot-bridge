window.__ModuleLoader__.load({
  id: 'dsh-grokbot-bridge',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'grokbot-bridge';
    const SLOT = 'sidebar.footer.action';
    const zh = {
      trigger: 'Grok Bot', title: 'Grok Bot 桥接', loading: '正在读取桥接状态…',
      sub: '让你出门时，也能让 Grok Bot 安排这台电脑上的 DeepSeek Harness 工作。',
      running: '桥接已开启 · 仅本机回环', paused: '桥接已暂停', disabledConfig: '插件配置已禁用桥接',
      starting: '正在启动桥接…', startFailed: '桥接启动失败', stateStale: '无法确认桥接状态',
      waiting: '等待 Grok Bot 调用', connected: 'Grok Bot 最近已连接 · 已成功调用 {count} 次',
      notAvailable: 'Grok Bot 当前无法调用', connectionStale: '连接状态可能已过期',
      lastSeen: '最近活动：{time}', lastActivity: '上次活动：{time}', never: '尚未收到调用',
      callCount: '{count} 次成功调用',
      step: '在 Grok Bot 中添加连接器',
      stepIntro: '打开 Grok Bot → 连接应用 → 你的插件 → 添加自定义连接器，然后按下面填写：',
      name: '名称', nameValue: 'DeepSeek Harness', type: '类型', typeValue: '命令',
      where: '运行位置', whereValue: '这台电脑', command: '命令', args: '参数',
      argsHint: '“参数”只填一个完整路径，不需要拆成多项。',
      copy: '复制', copyCommand: '复制命令', copyArgs: '复制参数', copyConfig: '复制配置', copied: '已复制',
      copyConfigText: 'Grok Bot → 连接应用 → 你的插件 → 添加自定义连接器\n名称：DeepSeek Harness\n类型：命令\n运行位置：这台电脑\n命令：{command}\n参数：{args}',
      securityTitle: '安全边界',
      security: '只监听本机回环地址，不开放局域网或公网；每次启动使用临时令牌。保护范围是当前 Windows 用户：同账户的其他程序也能调用。请只在个人 Bot 上添加它——能给你的 Bot 发消息的团队成员也可能指挥这台电脑。DSH 的审批弹窗和提问仍要你在这台电脑处理；Grok Bot 可按你的明确要求切换会话的权限预设（例如完全权限/免审批，切到后该会话不再逐次询问），也可以插话发送和注入上下文。',
      noteUnattended: '如果你出门后 DSH 停在审批或提问上，Grok Bot 只能看到“等待你处理”，不能在远端替你点允许；除非该会话已被你要求切到免审批的权限预设。',
      pause: '暂停桥接', enable: '开启桥接', rotate: '重置连接凭据', pausing: '正在暂停…', rotating: '正在重置…',
      pauseHint: '暂停或禁用后 Grok Bot 的调用会失败；重新开启会生成新的本机端口和临时凭据。暂停状态在 DSH 重启后仍会保留。',
      confirmRotate: '重置连接凭据并重启桥接？旧令牌会立即失效，Grok Bot 连接器下次调用时会读取新凭据。',
      refresh: '刷新', close: '关闭', errorTitle: '操作失败：{message}', bridgeError: '桥接错误：{message}',
      missingNode: '未找到 Node.js。请安装 Node.js 20+，或在插件配置中设置 nodePath。', noCommand: '桥接尚未就绪',
      copyFailed: '无法写入剪贴板，请手动选择复制。',
      err_settings_write_failed: '无法保存桥接设置，请检查数据目录权限。',
      err_endpoint_write_failed: '无法写入本机桥接连接文件，请检查数据目录权限。',
      err_listen_failed: '无法在本机启动桥接监听，请重试或重启 DSH。',
      err_start_failed: '桥接启动失败，请重试；若仍失败，请重启 DSH。',
      err_init_failed: '桥接初始化失败，请检查数据目录权限和插件文件。',
      err_runtime_file_missing: '桥接运行文件缺失，请重新安装插件。',
      stateLoading: '状态加载中', callCount: '{count} 次调用',
    };
    const en = {
      trigger: 'Grok Bot', title: 'Grok Bot bridge', loading: 'Loading bridge status…',
      sub: 'Let Grok Bot assign work to DeepSeek Harness on this computer while you are away.',
      running: 'Bridge is running · loopback only', paused: 'Bridge is paused', disabledConfig: 'Bridge is disabled by plugin config',
      starting: 'Starting bridge…', startFailed: 'Bridge failed to start', stateStale: 'Bridge status is unavailable',
      waiting: 'Waiting for a Grok Bot call', connected: 'Grok Bot active recently · {count} successful call(s)',
      notAvailable: 'Grok Bot cannot call right now', connectionStale: 'Connection status may be out of date',
      lastSeen: 'Last activity: {time}', lastActivity: 'Last activity: {time}', never: 'No calls received yet',
      callCount: '{count} successful call(s)',
      step: 'Add the connector in Grok Bot',
      stepIntro: 'Open Grok Bot → Connect apps → Your plugins → Add custom connector, then use:',
      name: 'Name', nameValue: 'DeepSeek Harness', type: 'Type', typeValue: 'Command',
      where: 'Run on', whereValue: 'This computer', command: 'Command', args: 'Arguments',
      argsHint: 'Put the whole path in the single “Arguments” field; do not split it.',
      copy: 'Copy', copyCommand: 'Copy command', copyArgs: 'Copy arguments', copyConfig: 'Copy setup', copied: 'Copied',
      copyConfigText: 'Grok Bot → Connect apps → Your plugins → Add custom connector\nName: DeepSeek Harness\nType: Command\nRun on: This computer\nCommand: {command}\nArguments: {args}',
      securityTitle: 'Security boundary',
      security: 'Listens on loopback only, never LAN or the public internet, with a fresh runtime token each start. The trust boundary is the current Windows user: other programs running as that user can call it too. Add it to a personal Bot only—team members who can message that Bot might also direct this computer. DSH approval prompts and questions still need you on this computer; when you explicitly ask, Grok Bot can switch a session\'s permission preset (for example full access with no per-action approvals) and can steer-send or inject context.',
      noteUnattended: 'If DSH stops for approval or a question while you are out, Grok Bot can only see that input is pending; it cannot click Allow for you unless you asked it to switch that session to a no-approval permission preset.',
      pause: 'Pause bridge', enable: 'Enable bridge', rotate: 'Reset connection token', pausing: 'Pausing…', rotating: 'Resetting…',
      pauseHint: 'Pausing or disabling makes Grok Bot calls fail. Enabling again creates a new local port and runtime token. The paused state survives a DSH restart.',
      confirmRotate: 'Reset the token and restart the bridge? The old token stops working immediately; the Grok Bot connector will read the new one on its next call.',
      refresh: 'Refresh', close: 'Close', errorTitle: 'Failed: {message}', bridgeError: 'Bridge error: {message}',
      missingNode: 'Node.js was not found. Install Node.js 20+ or set nodePath in the plugin config.', noCommand: 'Bridge is not ready yet',
      copyFailed: 'Could not write to the clipboard; select and copy the value manually.',
      err_settings_write_failed: 'Could not save bridge settings. Check write access to the data directory.',
      err_endpoint_write_failed: 'Could not write the local bridge endpoint file. Check write access to the data directory.',
      err_listen_failed: 'Could not start the local bridge listener. Retry or restart DSH.',
      err_start_failed: 'The bridge failed to start. Retry; if it still fails, restart DSH.',
      err_init_failed: 'Bridge initialization failed. Check the data directory and plugin files.',
      err_runtime_file_missing: 'A bundled bridge file is missing. Reinstall the plugin.',
      stateLoading: 'Loading status', callCount: '{count} calls',
    };
    const css = `
      .gb-root{display:contents}
      .gb-trigger{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:28px;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
      .gb-trigger:hover{background:var(--dsw-alias-bg-layer-2)}
      .gb-trigger.connected{border-color:var(--dsw-alias-state-success-primary)}
      .gb-trigger:focus-visible,.gb-btn:focus-visible,.gb-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .gb-scrim{position:fixed;inset:0;z-index:1000;background:color-mix(in srgb,var(--dsw-alias-bg-base) 62%,transparent);display:flex;justify-content:center;align-items:flex-start;padding:56px 16px 24px;box-sizing:border-box}
      .gb-panel{width:min(600px,100%);max-height:calc(100vh - 96px);overflow:auto;box-sizing:border-box;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:16px;font-family:var(--dsw-font-family,inherit);font-size:13px;line-height:19px}
      .gb-panel:focus{outline:none}
      .gb-head{display:flex;align-items:center;gap:8px;margin-bottom:6px}.gb-title{font-size:15px;font-weight:650;flex:1}
      .gb-sub{color:var(--dsw-alias-label-secondary);font-size:12px;margin-bottom:12px}
      .gb-link{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px;padding:2px 4px}
      .gb-link:hover{color:var(--dsw-alias-label-primary)}
      .gb-status{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);margin-bottom:7px}
      .gb-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}
      .gb-dot.on{background:var(--dsw-alias-state-success-primary)}.gb-dot.bad{background:var(--dsw-alias-state-error-primary)}
      .gb-status-text{font-weight:600;min-width:0;overflow-wrap:anywhere}.gb-status-meta{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:11px;text-align:right;overflow-wrap:anywhere}
      .gb-alert{padding:8px 10px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:7px;color:var(--dsw-alias-state-error-primary);font-size:12px;margin:8px 0;overflow-wrap:anywhere}
      .gb-section{margin-top:14px}.gb-section-title{font-size:12px;font-weight:650;color:var(--dsw-alias-label-primary);margin-bottom:5px}
      .gb-hint{font-size:12px;color:var(--dsw-alias-label-secondary);margin:4px 0 8px}
      .gb-grid{display:flex;flex-direction:column;gap:7px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);margin-bottom:8px}
      .gb-field{display:flex;align-items:center;gap:8px;min-width:0}
      .gb-field-label{flex:0 0 72px;color:var(--dsw-alias-label-secondary);font-size:12px}
      .gb-field-value{flex:1;min-width:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;overflow-wrap:anywhere;word-break:break-all}
      .gb-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 11px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
      .gb-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.gb-btn:disabled{opacity:.5;cursor:default}
      .gb-btn.small{height:24px;padding:0 8px;font-size:11px}
      .gb-btn.primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
      .gb-btn.danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      .gb-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:12px}
      .gb-note{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:10px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
      .gb-note-title{font-weight:650;color:var(--dsw-alias-label-primary);margin-bottom:3px}
      .gb-note-warn{color:var(--dsw-alias-state-warn-primary);margin-top:5px}
      .gb-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    `;
    const fmt = (s, vals = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => vals[k] === undefined ? m : String(vals[k]));
    async function api(path, payload, method = 'GET') {
      const res = await fetch(path, {
        method,
        headers: payload === undefined ? {} : { 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      let body;
      try { body = await res.json(); } catch {}
      if (!res.ok || body?.ok === false) {
        const e = new Error(body?.error?.message || ('HTTP ' + res.status));
        e.code = body?.error?.code;
        throw e;
      }
      return body.value;
    }

    function createButton(ctx) {
      const t = ctx.locale.bind(NS);
      return function GrokBotButton() {
        const [open, setOpen] = React.useState(false);
        const [state, setState] = React.useState(null);
        const [loadError, setLoadError] = React.useState(null);
        const [actionError, setActionError] = React.useState(null);
        const [busy, setBusy] = React.useState(null);
        const [copied, setCopied] = React.useState(null);
        const panelRef = React.useRef(null);
        const triggerRef = React.useRef(null);

        const load = React.useCallback(async () => {
          try {
            const next = await api('/dsh-grokbot/state');
            setState(next);
            setLoadError(null);
          } catch (e) {
            setLoadError(e);
          }
        }, []);

        React.useEffect(() => {
          void load();
          const id = setInterval(() => { void load(); }, 2500);
          return () => clearInterval(id);
        }, [load]);

        React.useEffect(() => {
          if (!open) return undefined;
          const previousFocus = document.activeElement;
          if (panelRef.current) panelRef.current.focus();
          const onKey = (ev) => {
            if (ev.key === 'Escape') { ev.preventDefault(); setOpen(false); return; }
            if (ev.key !== 'Tab') return;
            const panel = panelRef.current;
            if (!panel) return;
            const focusable = Array.from(panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
              .filter((el) => !el.disabled && el.tabIndex !== -1 && (el.offsetWidth > 0 || el.offsetHeight > 0));
            if (!focusable.length) { ev.preventDefault(); return; }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const index = focusable.indexOf(document.activeElement);
            if (ev.shiftKey) {
              if (index <= 0) { ev.preventDefault(); last.focus(); }
            } else if (index === -1 || index === focusable.length - 1) {
              ev.preventDefault();
              first.focus();
            }
          };
          document.addEventListener('keydown', onKey);
          return () => {
            document.removeEventListener('keydown', onKey);
            const target = previousFocus && typeof previousFocus.focus === 'function' ? previousFocus : triggerRef.current;
            if (target) target.focus();
          };
        }, [open]);

        const act = async (key, operation) => {
          if (busy) return;
          setBusy(key);
          setActionError(null);
          try {
            await operation();
            await load();
          } catch (e) {
            setActionError(e);
          } finally {
            setBusy(null);
          }
        };

        const copy = async (key, text) => {
          if (!text) return;
          try {
            await navigator.clipboard.writeText(text);
            setCopied(key);
            window.setTimeout(() => setCopied((current) => current === key ? null : current), 1600);
          } catch {
            setActionError(t('copyFailed'));
          }
        };

        const command = state?.command?.executable ?? '';
        const args = Array.isArray(state?.command?.args) ? state.command.args.join(' ') : '';
        const setupText = fmt(t('copyConfigText'), { command, args });
        const enabled = Boolean(state?.enabled);
        const running = Boolean(state?.running);
        const localize = (error, prefix) => {
          if (!error) return '';
          if (error.code) {
            const key = 'err_' + error.code;
            const translated = t(key);
            if (translated !== key) return translated;
          }
          return fmt(prefix, { message: error.message || String(error) });
        };
        const expired = Boolean(loadError);
        const lastSeenTime = state?.connected?.lastSeenAt ? new Date(state.connected.lastSeenAt).toLocaleString() : '';
        const lastSeenMs = Date.parse(state?.connected?.lastSeenAt || '');
        const recentlyActive = !expired && running && (
          Number(state?.connected?.inFlight ?? 0) > 0
          || (Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs <= 90_000)
        );
        let statusText;
        let connectionText;
        let connectionMeta = '';
        let statusDot = 'gb-dot';
        let connectionDot = 'gb-dot';
        if (!state) {
          statusText = t('loading');
          connectionText = t('loading');
        } else if (expired) {
          statusText = t('stateStale');
          connectionText = t('connectionStale');
          statusDot = 'gb-dot bad';
        } else {
          if (running) { statusText = t('running'); statusDot = 'gb-dot on'; }
          else if (!enabled) statusText = state.configEnabled === false ? t('disabledConfig') : t('paused');
          else if (state.error) { statusText = t('startFailed'); statusDot = 'gb-dot bad'; }
          else statusText = t('starting');
          if (!running) {
            connectionText = t('notAvailable');
            connectionMeta = !enabled
              ? (state.configEnabled === false ? t('disabledConfig') : t('paused'))
              : state.error ? t('startFailed') : t('starting');
          } else if (recentlyActive) {
            connectionText = fmt(t('connected'), { count: state.connected.callsServed });
            connectionMeta = lastSeenTime ? fmt(t('lastSeen'), { time: lastSeenTime }) : '';
            connectionDot = 'gb-dot on';
          } else {
            connectionText = t('waiting');
            connectionMeta = state.connected?.seen
              ? `${fmt(t('lastActivity'), { time: lastSeenTime })} · ${fmt(t('callCount'), { count: state.connected.callsServed })}`
              : t('never');
          }
        }
        const errors = [];
        if (loadError) errors.push(localize(loadError, t('bridgeError')));
        if (actionError) errors.push(localize(actionError, t('errorTitle')));
        if (state?.error) errors.push(localize(state.error, t('bridgeError')));

        const field = (label, value, key, copyKey) => h('div', { className: 'gb-field', key },
          h('div', { className: 'gb-field-label' }, label),
          h('div', { className: 'gb-field-value' }, value || '—'),
          copyKey ? h('button', {
            type: 'button', className: 'gb-btn small', onClick: () => void copy(copyKey, value),
            'aria-label': label + ' ' + t('copy'),
          }, copied === copyKey ? t('copied') : t('copy')) : null);

        const icon = h('svg', { width: 15, height: 15, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': true },
          h('rect', { x: 4.5, y: 7, width: 27, height: 19, rx: 5, stroke: 'currentColor', strokeWidth: 2.4 }),
          h('path', { d: 'm11.5 13 4.3 3.5-4.3 3.5', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('path', { d: 'M18.5 20h6', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round' }),
          h('circle', { cx: 28, cy: 28, r: 3.6, fill: 'var(--dsw-alias-brand-primary)' }));

        const trigger = h('button', {
          type: 'button',
          ref: triggerRef,
          className: 'gb-trigger' + (recentlyActive ? ' connected' : ''),
          title: t('title'), 'aria-label': t('title'),
          onClick: () => { setOpen(true); setActionError(null); void load(); },
        }, icon, h('span', null, t('trigger')));

        const header = h('div', { className: 'gb-head' },
          h('div', { className: 'gb-title' }, t('title')),
          h('button', { type: 'button', className: 'gb-link', onClick: () => void load() }, t('refresh')),
          h('button', { type: 'button', className: 'gb-link', onClick: () => setOpen(false), 'aria-label': t('close') }, '✕'));

        const statusRows = [
          h('div', { className: 'gb-status', key: 'bridge' },
            h('span', { className: statusDot, 'aria-hidden': true }),
            h('span', { className: 'gb-status-text' }, statusText),
            state?.port && running && !expired ? h('span', { className: 'gb-status-meta' }, `${state.host}:${state.port}`) : null),
          h('div', { className: 'gb-status', key: 'connection' },
            h('span', { className: connectionDot, 'aria-hidden': true }),
            h('span', { className: 'gb-status-text' }, connectionText),
            connectionMeta ? h('span', { className: 'gb-status-meta' }, connectionMeta) : null),
        ];

        const fields = [
          field(t('name'), t('nameValue'), 'name'),
          field(t('type'), t('typeValue'), 'type'),
          field(t('where'), t('whereValue'), 'where'),
          field(t('command'), command, 'command', 'command'),
          field(t('args'), args, 'args', 'args'),
        ];

        const stepCard = h('div', { className: 'gb-grid', key: 'fields' }, fields);
        const setup = state ? h('div', { className: 'gb-section' },
          h('div', { className: 'gb-section-title' }, t('step')),
          h('div', { className: 'gb-hint' }, t('stepIntro')),
          stepCard,
          h('div', { className: 'gb-hint' }, t('argsHint')),
          !command ? h('div', { className: 'gb-alert', role: 'alert' }, state.command ? t('noCommand') : t('missingNode')) : null,
          h('div', { className: 'gb-actions' },
            h('button', { type: 'button', className: 'gb-btn primary', disabled: !command || !running || expired, onClick: () => void copy('setup', setupText) }, copied === 'setup' ? t('copied') : t('copyConfig')))) : null;

        const buttonBar = h('div', { className: 'gb-actions' },
          state?.configEnabled === false ? null : h('button', {
            type: 'button', className: 'gb-btn' + (enabled ? ' danger' : ' primary'), disabled: !!busy,
            onClick: () => void act('toggle', () => api('/dsh-grokbot/set-enabled', { enabled: !enabled }, 'POST')),
          }, busy === 'toggle' ? (enabled ? t('pausing') : t('starting')) : enabled ? t('pause') : t('enable')),
          state?.configEnabled === false ? null : h('button', {
            type: 'button', className: 'gb-btn', disabled: !!busy || !enabled,
            onClick: () => { if (window.confirm(t('confirmRotate'))) void act('rotate', () => api('/dsh-grokbot/reset', {}, 'POST')); },
          }, busy === 'rotate' ? t('rotating') : t('rotate')));
        const actions = h(React.Fragment, null, buttonBar, h('div', { className: 'gb-hint' }, t('pauseHint')));

        const security = h('div', { className: 'gb-note' },
          h('div', { className: 'gb-note-title' }, t('securityTitle')),
          h('div', null, t('security')),
          h('div', { className: 'gb-note-warn' }, t('noteUnattended')));

        const panel = open ? h('div', {
          className: 'gb-scrim',
          onMouseDown: (ev) => { if (ev.target === ev.currentTarget) setOpen(false); },
        }, h('div', {
          className: 'gb-panel', role: 'dialog', 'aria-modal': true, 'aria-label': t('title'),
          tabIndex: -1, ref: panelRef,
        },
          header,
          h('span', { className: 'gb-sr', role: 'status', 'aria-live': 'polite' }, copied ? t('copied') : ''),
          h('div', { className: 'gb-sub' }, t('sub')),
          errors.length ? h('div', { className: 'gb-alert', role: 'alert' }, errors.join(' ')) : null,
          state ? statusRows : h('div', { className: 'gb-hint' }, t('loading')),
          setup,
          actions,
          security)) : null;

        return h(React.Fragment, null, h('style', null, css), h('span', { className: 'gb-root' }, trigger, panel));
      };
    }

    const inject = ['slots', 'locale'];
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'grokbot-bridge: dictionaries');
      const Button = createButton(ctx);
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: 'grokbot-bridge-trigger',
        order: 41,
        label: () => ctx.locale.bind(NS)('trigger'),
        locale: NS,
      }, Button));
    }
    return { inject, apply };
  },
});
