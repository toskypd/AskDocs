// All styles live inside the shadow root, so the host page and the widget cannot affect each other.
export const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.launcher { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; width: 56px; height: 56px; border-radius: 50%;
  border: 0; background: #4f46e5; color: #fff; cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,.2); display: grid; place-items: center; }
.launcher svg { width: 26px; height: 26px; }
button:focus-visible, textarea:focus-visible, a:focus-visible { outline: 3px solid #a5b4fc; outline-offset: 2px; }
.panel { position: fixed; right: 20px; bottom: 88px; z-index: 2147483000; width: 380px; max-width: calc(100vw - 40px);
  height: min(600px, calc(100vh - 120px)); background: #fff; color: #0f172a; border-radius: 16px; box-shadow: 0 12px 40px rgba(0,0,0,.25);
  display: flex; flex-direction: column; overflow: hidden; font-size: 14px; line-height: 1.5; }
.panel[hidden] { display: none; }
.header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; background: #4f46e5; color: #fff; }
.header h2 { margin: 0; font-size: 15px; font-weight: 600; color: #fff; }
.icon-btn { background: transparent; border: 0; color: inherit; cursor: pointer; padding: 6px; border-radius: 8px; font-size: 18px; line-height: 1; }
.log { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.turn { display: flex; flex-direction: column; gap: 10px; }
.msg { max-width: 85%; padding: 8px 12px; border-radius: 14px; word-wrap: break-word; overflow-wrap: anywhere; }
.msg p { margin: 0 0 6px; } .msg p:last-child { margin-bottom: 0; }
.msg ul, .msg ol { margin: 4px 0; padding-left: 20px; }
.bot { background: #f1f5f9; align-self: flex-start; border-top-left-radius: 4px; }
.user { background: #4f46e5; color: #fff; align-self: flex-end; border-top-right-radius: 4px; white-space: pre-wrap; }
.cite { font-size: 10px; font-weight: 700; color: #3730a3; margin: 0; padding: 0; line-height: 0; vertical-align: super; }
.msg a { color: #4338ca; }
.sources { margin-top: 6px; padding-top: 6px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #475569; }
.sources div { margin-top: 2px; }
.meta { display: flex; gap: 6px; margin-top: 6px; align-items: center; font-size: 12px; color: #64748b; }
.meta button { background: transparent; border: 1px solid #cbd5e1; border-radius: 8px; cursor: pointer; padding: 2px 8px; font-size: 12px; color: #334155; }
.meta button[aria-pressed="true"] { background: #e0e7ff; border-color: #6366f1; }
.error { color: #b91c1c; }
.suggestions { display: flex; flex-wrap: wrap; gap: 6px; }
.suggestions button { border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3; border-radius: 999px; padding: 4px 10px; cursor: pointer; font-size: 13px; }
form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e2e8f0; background: #fff; }
textarea { flex: 1; resize: none; border: 1px solid #cbd5e1; border-radius: 10px; padding: 8px 10px; font-size: 14px; max-height: 120px; color: #0f172a; background: #fff; }
.send { border: 0; border-radius: 10px; padding: 0 14px; background: #4f46e5; color: #fff; cursor: pointer; font-weight: 600; }
.send.stop { background: #475569; }
.send:disabled { opacity: .5; cursor: not-allowed; }
.typing { color: #64748b; font-style: italic; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (max-width: 640px) {
  .panel { right: 0; bottom: 0; width: 100vw; max-width: 100vw; height: 100dvh; border-radius: 0; }
}
`;
