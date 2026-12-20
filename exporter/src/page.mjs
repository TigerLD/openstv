// Browser interface: markup, styles and client script in one template.
// Served with a per-response CSP nonce; no template interpolation inside.
import { normalizeLang } from "./i18n.mjs";
import { CABLE_PRESETS, OTDR_PRESETS } from "./registries.mjs";
import { CHART_HINT_TRACES } from "./excel.mjs";

const PAGE_RU = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenSTV</title>
<style>
  :root { --face:#f0f0f0; --panel:#fff; --border:#a6a6a6; --light:#d9d9d9; --sel:#0078d7; --text:#000; --muted:#666; --accent:#0a64ad; --ok:#107c10; --warn:#9a6700; --err:#c42b1c; }
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  html, body { height:100%; }
  body { margin:0; background:var(--face); color:var(--text); font:9pt "Segoe UI", Tahoma, sans-serif; overflow:hidden; display:flex; flex-direction:column; height:100vh; }
  button { font:9pt "Segoe UI", Tahoma, sans-serif; padding:3px 10px; border:1px solid #adadad; background:#fdfdfd; cursor:pointer; white-space:nowrap; }
  button:hover:not(:disabled) { background:#e5f3ff; border-color:#7eb4ea; }
  button:active:not(:disabled) { background:#cce8ff; }
  button:disabled { color:#999; background:#f5f5f5; cursor:default; }
  button.primary { background:#e1f0fb; border-color:#7eb4ea; font-weight:600; }
  button.wide { width:100%; margin-top:6px; }
  button.ghost { padding:3px 8px; }
  input, select, textarea { font:9pt "Segoe UI", Tahoma, sans-serif; border:1px solid #adadad; background:#fff; padding:2px 4px; min-width:0; }
  input:focus, select:focus, textarea:focus { outline:1px solid #0078d7; outline-offset:-1px; }
  textarea { width:100%; resize:vertical; font:9pt Consolas, "Courier New", monospace; }
  /* ---- menu bar ---- */
  .menubar { display:flex; align-items:center; height:23px; flex:none; background:var(--face); border-bottom:1px solid #d0d0d0; user-select:none; }
  .menubar .brand { font-weight:600; padding:0 10px 0 8px; }
  .menu { position:relative; }
  .menu > button { border:0; background:transparent; height:23px; padding:0 9px; }
  .menu > button:hover, .menu.open > button { background:#cce8ff; }
  .menu .pop { position:absolute; left:0; top:23px; min-width:245px; background:#fff; border:1px solid var(--border); box-shadow:2px 2px 5px rgba(0,0,0,.18); z-index:60; padding:2px 0; display:none; }
  .menu.open .pop { display:block; }
  .menu .pop button { display:block; width:100%; text-align:left; border:0; background:#fff; padding:4px 24px 4px 26px; }
  .menu .pop button:hover { background:#cce8ff; }
  .menu .pop .sep { height:1px; background:#e2e2e2; margin:3px 0; }
  .menubar .spacer { flex:1; }
  .menubar .ver { color:var(--muted); padding:0 10px; font-size:8pt; }
  /* ---- toolbar ---- */
  .toolbar { display:flex; align-items:stretch; gap:1px; padding:2px 4px; min-height:58px; flex:none; flex-wrap:wrap; background:var(--face); border-bottom:1px solid #c8c8c8; overflow:visible; }
  .toolbar button { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0; min-width:50px; height:52px; border:1px solid transparent; background:transparent; padding:1px 5px; flex:0 0 auto; }
  .toolbar button:hover:not(:disabled) { background:#e5f3ff; border-color:#99c9e8; }
  .toolbar button .ico { font-size:18px; line-height:22px; color:#2b579a; }
  .toolbar button .cap { font-size:8pt; color:#222; }
  .toolbar .sep { width:1px; background:#c8c8c8; margin:6px 5px; }
  /* ---- work area ---- */
  .work { display:flex; flex:1; min-width:0; min-height:0; overflow:hidden; }
  .work.nofiles .files, .work.nofiles #resizeFiles { display:none; }
  .files { display:flex; flex-direction:column; flex:0 0 auto; width:284px; min-width:180px; max-width:40%; background:#fff; border-right:1px solid #c8c8c8; overflow:hidden; }
  .pathbar { display:flex; flex-wrap:wrap; gap:3px; padding:3px; border-bottom:1px solid #e0e0e0; background:var(--face); align-items:center; }
  .pathbar input { flex:1 1 90px; }
  .stats { padding:3px 6px; color:var(--muted); font-size:8pt; border-bottom:1px solid #e0e0e0; background:var(--face); }
  .filelist { flex:1; overflow:auto; }
  .viewer { display:flex; flex-direction:column; flex:1 1 auto; min-width:320px; min-height:0; background:var(--face); overflow:hidden; }
  .viewhead { display:flex; align-items:center; gap:8px; padding:2px 6px; border-bottom:1px solid #d0d0d0; background:var(--face); font-size:8.5pt; min-height:24px; flex:none; overflow:hidden; }
  .viewhead .name { font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:34%; }
  .viewhead .meta { color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1; }
  .viewhead button { flex:none; }
  .viewhead button.slim { padding:1px 6px; font-size:11px; }
  .viewhead .spacer { flex:1; }
  .chartarea { flex:1 1 auto; min-height:160px; min-width:0; padding:2px; background:#fff; border-bottom:1px solid #c8c8c8; overflow:hidden; }
  #chart { width:100%; height:100%; display:block; background:#fff; cursor:crosshair; touch-action:none; }
  .navbar { flex:none; height:50px; padding:2px; background:#fff; border-bottom:1px solid #c8c8c8; }
  .navbar[hidden] { display:none; }
  #nav { width:100%; height:100%; display:block; cursor:grab; touch-action:none; }
  #nav.dragging { cursor:grabbing; }
  .eventarea { height:184px; min-height:110px; flex:none; display:flex; flex-direction:column; background:#fff; overflow:hidden; }
  .eventarea .evtable { flex:1; max-height:none; overflow:auto; }
  .side { flex:0 0 auto; width:300px; min-width:180px; max-width:40%; overflow-y:auto; overflow-x:hidden; background:#fff; border-left:1px solid #c8c8c8; }
  /* Panel splitters: a thin opaque strip between panes. Pointer capture keeps
     the drag alive when the cursor leaves the window. */
  .resizer { flex:none; position:relative; z-index:4; background:var(--light); touch-action:none; user-select:none; }
  .resizer.v { width:5px; cursor:col-resize; border-left:1px solid #c8c8c8; border-right:1px solid #c8c8c8; }
  .resizer.h { height:5px; cursor:row-resize; border-top:1px solid #c8c8c8; border-bottom:1px solid #c8c8c8; }
  .resizer:hover, body.resizing-col .resizer.v { background:#7eb4ea; }
  .resizer.h:hover, body.resizing-row .resizer.h { background:#7eb4ea; }
  body.resizing-col, body.resizing-col * { cursor:col-resize !important; user-select:none !important; }
  body.resizing-row, body.resizing-row * { cursor:row-resize !important; user-select:none !important; }
  .sidehead { padding:3px 6px; background:#e8e8e8; border-bottom:1px solid #c8c8c8; font-weight:600; font-size:8.5pt; }
  .params { border-top:1px solid #e0e0e0; font-size:8.5pt; }
  .params table { border-collapse:collapse; width:100%; table-layout:fixed; }
  .params td { padding:1px 5px; border-bottom:1px solid #ededed; vertical-align:top; }
  .params td.k { width:46%; color:#333; background:#fafafa; white-space:normal; overflow-wrap:anywhere; }
  .params td.v { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .statusbar { height:23px; min-height:23px; flex:none; display:flex; align-items:center; gap:12px; padding:0 6px; background:var(--face); border-top:1px solid #c8c8c8; font-size:8.5pt; white-space:nowrap; overflow:hidden; position:relative; z-index:5; }
  .statusbar .spacer { flex:1; }
  .statusbar label { display:inline-flex; align-items:center; gap:4px; flex:none; }
  #vReadout { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #statusInfo { flex:none; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:40%; }
  /* ---- tables ---- */
  .filelist table { table-layout:fixed; width:100%; }
  .filelist th:nth-child(1), .filelist td:nth-child(1) { width:28px; }
  .filelist th:nth-child(2), .filelist td:nth-child(2) { width:auto; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .filelist th:nth-child(3), .filelist td:nth-child(3) { width:75px; }
  .filelist th:nth-child(4), .filelist td:nth-child(4) { width:44px; }
  .tablewrap { overflow:auto; }
  .evtable { overflow:auto; }
  table { border-collapse:collapse; width:100%; font-size:8.5pt; }
  thead th { position:sticky; top:0; z-index:2; background:#f0f0f0; border:1px solid #c8c8c8; padding:2px 5px; text-align:left; font-weight:400; white-space:nowrap; }
  tbody td { border:1px solid #e6e6e6; padding:1px 5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  tbody tr:nth-child(even) td { background:#fafafa; }
  tbody tr:hover td { background:#eaf6ff; }
  tbody tr.over td { background:#fff0f0; }
  tbody tr.over td:nth-child(4), tbody tr.over td:nth-child(5) { color:#b00020; font-weight:600; }
  tbody tr.sel td { background:var(--sel); color:#fff; }
  th.r, td.r { text-align:right; }
  th.c, td.c { text-align:center; width:30px; }
  .bad { color:var(--err); font-weight:600; }
  table.limits { width:100%; margin-top:4px; }
  table.limits thead th { position:static; }
  table.limits th, table.limits td { border:1px solid #d0d0d0; padding:2px 4px; }
  table.limits input { width:76px; }
  /* ---- dialogs ---- */
  .overlay { position:fixed; inset:0; background:rgba(0,0,0,.18); display:flex; align-items:center; justify-content:center; z-index:100; }
  .overlay[hidden] { display:none; }
  .dialog { background:var(--face); border:1px solid #7a7a7a; box-shadow:0 4px 18px rgba(0,0,0,.25); width:min(880px,94vw); max-height:92vh; display:flex; flex-direction:column; }
  .dialog.narrow { width:min(520px,94vw); }
  .dlgtitle { display:flex; align-items:center; background:#e8e8e8; border-bottom:1px solid #c8c8c8; padding:3px 4px 3px 8px; font-weight:600; }
  .dlgtitle span { flex:1; }
  .dlgtitle button { border:0; background:transparent; padding:2px 8px; }
  .dlgbody { padding:8px; overflow:auto; }
  .dlgbody h3 { margin:10px 0 4px; font-size:9pt; color:#333; border-bottom:1px solid #d8d8d8; padding-bottom:2px; }
  .dlgbody h3:first-child { margin-top:0; }
  .dlgfoot { display:flex; gap:6px; justify-content:flex-end; padding:6px 8px; border-top:1px solid #d0d0d0; background:var(--face); }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:6px 14px; }
  .edits { display:grid; grid-template-columns:repeat(3,1fr); gap:4px 12px; }
  .fl { display:block; color:#444; font-size:8.5pt; margin:6px 0 2px; }
  .span2 { grid-column:1 / -1; }
  .row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
  .chk { display:inline-flex; gap:5px; align-items:center; }
  .lbl { color:#444; }
  pre#log { margin:0; max-height:340px; overflow:auto; font:9pt/1.4 Consolas, monospace; background:#fff; color:#111; border:1px solid #adadad; padding:6px; white-space:pre-wrap; }
  #log .ok { color:var(--ok); } #log .warn { color:var(--warn); } #log .err { color:var(--err); }
  body.busy { cursor:progress; }
  .hint { color:var(--muted); font-size:8pt; }
  #dropHint { position:fixed; inset:0; z-index:200; display:flex; align-items:center; justify-content:center; background:rgba(10,100,173,.12); border:3px dashed var(--accent); pointer-events:none; }
  #dropHint div { background:#fff; border:1px solid var(--accent); padding:14px 22px; font-size:11pt; color:var(--accent); box-shadow:0 3px 14px rgba(0,0,0,.18); }
  /* ---- print ---- */
  #printArea { display:none; }
  @media print {
    body { background:#fff; overflow:visible; }
    body > *:not(#printArea) { display:none !important; }
    #printArea { display:block !important; font:10pt/1.4 "Times New Roman", serif; color:#000; }
    #printArea h1 { font-size:15pt; margin:0 0 2px; }
    #printArea h2 { font-size:11pt; margin:12px 0 5px; color:#222; }
    #printArea .note { color:#555; margin-bottom:8px; font-size:8.5pt; }
    #printArea .printhead { display:flex; align-items:flex-start; gap:16px; }
    #printArea .printhead h1 { flex:1; }
    #printArea .printhead img { max-height:64px; max-width:180px; object-fit:contain; }
    #printArea .printtext { margin:4px 0 8px; white-space:pre-wrap; }
    #printArea .printsign { margin-top:18px; white-space:pre-wrap; }
    #printArea table { width:100%; border-collapse:collapse; font-size:8.5pt; }
    #printArea th, #printArea td { border:1px solid #666; padding:2px 4px; text-align:left; }
    #printArea tr { page-break-inside:avoid; }
    #printArea svg { width:100%; height:230px; display:block; }
  }
  @media (max-width:1100px) {
    .files { width:240px; }
    .side { width:250px; }
    .edits { grid-template-columns:1fr 1fr; }
  }
  @media (max-width:1024px) {
    .work { overflow-x:auto; overflow-y:hidden; }
    .files { width:200px; min-width:180px; }
    .side { width:210px; min-width:180px; }
  }
  @media (max-height:520px) {
    .viewer { overflow-y:auto; }
    .chartarea { flex:0 0 160px; }
  }
</style>
</head>
<body>
<div class="menubar">
  <div class="brand">OpenSTV</div>
  <div class="menu" data-menu><button>Файл</button><div class="pop">
    <button data-cmd="browseFiles">Открыть файлы…</button>
    <button data-cmd="browse">Открыть папку…</button>
    <button data-cmd="scan">Сканировать</button>
    <div class="sep"></div>
    <button data-cmd="create">Создать трассу…</button>
    <button data-cmd="save">Сохранить изменённую копию</button>
    <button data-cmd="closeTrace">Закрыть трассу</button>
    <div class="sep"></div>
    <button data-cmd="quit">Выход</button>
  </div></div>
  <div class="menu" data-menu><button>Вид</button><div class="pop">
    <button data-cmd="files">Таблица файлов</button>
    <button data-cmd="log">Журнал</button>
    <button data-cmd="settings">Настройки…</button>
    <div class="sep"></div>
    <button data-cmd="zoom1">Показать всю трассу</button>
  </div></div>
  <div class="menu" data-menu><button>Отчёт</button><div class="pop">
    <button data-cmd="xlsx">Отчёт по трассам в Excel</button>
    <button data-cmd="csv">Таблица событий в CSV</button>
    <button data-cmd="print">Печать текущей трассы</button>
    <button data-cmd="printAll">Печать всех выбранных</button>
    <div class="sep"></div>
    <button data-cmd="span">Отчёт по участку A→B</button>
    <button data-cmd="protocol">Протокол ВОЛС…</button>
  </div></div>
  <div class="menu" data-menu><button>Сервис</button><div class="pop">
    <button data-cmd="batch">Пакетное преобразование…</button>
    <button data-cmd="measure">Параметры измерения…</button>
    <button data-cmd="registries">Реестры OTDR и кабелей…</button>
    <button data-cmd="props">Свойства трассы и события…</button>
    <div class="sep"></div>
    <button data-cmd="bidir">Двунаправленный режим</button>
    <button data-cmd="crop">Обрезать по A/B</button>
    <button data-cmd="smooth">Шумоподавитель A/B</button>
    <button data-cmd="png">Скриншот графика</button>
    <button data-cmd="visual">Правка графика</button>
  </div></div>
  <div class="menu" data-menu><button>Справка</button><div class="pop">
    <button data-cmd="about">О программе</button>
    <button data-cmd="gaps">Что умеет OpenSTV</button>
  </div></div>
  <div class="spacer"></div>
  <div class="ver">v__VERSION__</div>
</div>

<div class="toolbar">
  <button id="tbOpen" title="Открыть файлы трасс"><span class="ico">📂</span><span class="cap">Открыть</span></button>
  <button id="tbSave" title="Сохранить изменённую копию"><span class="ico">💾</span><span class="cap">Сохранить</span></button>
  <button id="tbPrint" title="Печать / PDF"><span class="ico">🖨</span><span class="cap">Печать</span></button>
  <button id="tbTable" title="Показать или скрыть список файлов"><span class="ico">▦</span><span class="cap">Таблица</span></button>
  <span class="sep"></span>
  <button id="tbZoomIn" title="Приблизить"><span class="ico">🔍</span><span class="cap">Зум +</span></button>
  <button id="tbZoomOut" title="Отдалить"><span class="ico">🔎</span><span class="cap">Зум −</span></button>
  <button id="tbZoom1" title="Показать всю трассу"><span class="ico">1:1</span><span class="cap">Зум 1:1</span></button>
  <span class="sep"></span>
  <button id="tbSettings" title="Настройки"><span class="ico">⚙</span><span class="cap">Настройки</span></button>
  <button id="tbProps" title="Свойства трассы и события"><span class="ico">🛈</span><span class="cap">Свойства</span></button>
  <button id="tbReports" title="Отчёты и протоколы"><span class="ico">📊</span><span class="cap">Отчёты</span></button>
</div>

<div class="work" id="work">
  <aside class="files" id="filesPane">
    <div class="pathbar">
      <input id="dir" placeholder="Папка с трассами или файл">
      <button id="browseDir" title="Выбрать папку">📁</button>
      <button id="browseFiles" title="Выбрать один или несколько файлов">📄</button>
      <button class="primary" id="scan" title="Сканировать папку">Сканировать</button>
    </div>
    <label class="chk" style="padding:2px 6px;border-bottom:1px solid #e0e0e0"><input type="checkbox" id="rec" checked> подпапки</label>
    <div class="stats" id="stats">Папка не выбрана</div>
    <div class="filelist" id="resultCard" hidden>
      <table>
        <thead><tr>
          <th class="c"><input type="checkbox" id="all" checked></th>
          <th>Файл</th><th class="r">Окно данных, км</th><th>CRC</th>
        </tr></thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
  </aside>

  <div class="resizer v" id="resizeFiles" title="Изменить ширину панели файлов"></div>

  <section class="viewer" id="viewerCard" hidden>
    <div class="viewhead">
      <span class="name" id="vName">—</span>
      <span class="meta" id="vMeta"></span>
      <span class="spacer"></span>
      <button class="ghost slim" id="vReveal" title="Открыть папку с файлом">📂</button>
      <button class="ghost slim" id="vPng" title="Сохранить график в PNG">PNG</button>
      <button class="ghost slim" id="vPrint" title="Печать / PDF">🖨</button>
      <button class="ghost slim" id="vClose" title="Закрыть трассу">✕</button>
    </div>
    <div class="chartarea">
      <svg id="chart" viewBox="0 0 1000 340" preserveAspectRatio="none"></svg>
    </div>
    <div class="navbar" id="navWrap" hidden>
      <svg id="nav" preserveAspectRatio="none"></svg>
    </div>
    <div class="resizer h" id="resizeEvents" title="Изменить высоту таблицы событий"></div>
    <div class="eventarea">
      <div class="sidehead" style="display:flex;align-items:center;gap:10px">События<span class="hint" id="evSel"></span><span class="hint bad" id="vLimitNote" hidden></span><span style="flex:1"></span><button class="ghost slim" id="evDetect" title="Найти события по трассе и заменить таблицу" hidden>Автопоиск (эксперим.)</button></div>
      <div class="evtable">
        <table><thead><tr>
          <th>Тип</th><th class="r">№</th><th class="r" id="evDistHead">Дистанция, м</th>
          <th class="r">Потери, дБ</th><th class="r">Отражение, дБ</th><th class="r">Затухание, дБ/км</th><th>Комментарий</th>
        </tr></thead><tbody id="vEvents"></tbody></table>
      </div>
      <div id="vEventsNote" style="display:none;color:#b00020;font-size:8.5pt;padding:4px 2px"></div>
    </div>
  </section>

  <div class="resizer v" id="resizeSide" title="Изменить ширину панели параметров"></div>

  <aside class="side">
    <div class="sidehead">Параметры</div>
    <div class="params" id="vParams"></div>
  </aside>
</div>

<div class="statusbar">
  <span id="vReadout">Курсоры: —</span>
  <span id="lgBack" hidden style="color:#107c10">обратная трасса</span>
  <span class="spacer"></span>
  <label title="Линейная аппроксимация наклона между курсорами"><input type="checkbox" id="lsa"> LSA</label>
  <span id="statusInfo"></span>
</div>

<div class="overlay" id="dlgProps" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Свойства трассы и события</span><button data-close="dlgProps">✕</button></div>
    <div class="dlgbody">
      <h3>Событие</h3>
      <div class="edits">
        <div><label class="fl" id="evDistLabel">Расстояние, км</label><input id="evDist"></div>
        <div><label class="fl">Потери, дБ</label><input id="evLoss" value="0"></div>
        <div><label class="fl">Отражение, дБ</label><input id="evRefl" value="0"></div>
        <div><label class="fl">Затухание, дБ/км</label><input id="evSlope" value="0"></div>
        <div><label class="fl">Тип</label><select id="evType"><option value="loss">Потери</option><option value="reflection">Отражение</option></select></div>
        <div><label class="fl">Комментарий</label><input id="evComment"></div>
      </div>
      <div class="row" style="margin-top:6px">
        <button id="evAdd">Добавить</button>
        <button id="evUpdate">Сохранить выбранное</button>
        <button id="evDelete">Удалить выбранное</button>
        <span class="hint" id="evSelDlg"></span>
      </div>

      <h3>Паспорт трассы</h3>
      <div class="edits">
        <div><label class="fl">Дата и время (UTC)</label><input id="eDate"></div>
        <div><label class="fl">Кабель</label><input id="eCable"></div>
        <div><label class="fl">Волокно</label><input id="eFiber"></div>
        <div><label class="fl">Оператор</label><input id="eOperator"></div>
        <div><label class="fl">Начало (A)</label><input id="eLocA"></div>
        <div><label class="fl">Конец (B)</label><input id="eLocB"></div>
        <div><label class="fl">Показатель преломления</label><input id="eIor"></div>
        <div><label class="fl">Комментарий</label><input id="eComment"></div>
        <div class="span2"><label class="fl">Куда сохранить копию</label>
          <div class="row"><input id="eOutDir" placeholder="рядом с исходным файлом"><button class="ghost" data-pick="eOutDir">…</button></div></div>
      </div>
      <button class="primary wide" id="vSave">Сохранить изменённую копию</button>

      <h3>Операции с трассой</h3>
      <div class="edits">
        <div><label class="fl">Ширина сглаживания, точек</label><input id="dWidth" value="9"></div>
        <div class="span2"><label class="fl">Куда сохранить результат</label>
          <div class="row"><input id="tOutDir" placeholder="рядом с исходным файлом"><button class="ghost" data-pick="tOutDir">…</button></div></div>
      </div>
      <div class="row" style="margin-top:6px">
        <button id="vCrop">Обрезать по A/B</button>
        <button id="vSmooth">Шумоподавить A/B</button>
        <button id="vBiDir">Двунаправленный режим</button>
        <button id="vBiDirAuto">Автоподбор обратной</button>
        <button id="vVisual">Правка графика</button>
        <button id="vApplyVisual" disabled>Сохранить правку</button>
      </div>
      <div class="hint" style="margin-top:4px"><span id="vToolsHint"></span> <span id="vEditHint"></span></div>

      <div id="biDirBox" hidden>
        <h3>Двунаправленное сравнение <span id="biDirMeta" style="font-weight:400;color:#666"></span></h3>
        <div class="evtable" style="max-height:220px">
          <table><thead><tr>
            <th class="r">№</th><th class="r" id="biDistHead">Дистанция, км</th><th class="r">Прямые, дБ</th><th class="r">Обратные, дБ</th>
            <th class="r">Средние, дБ</th><th class="r">Отражение пр./обр.</th><th>Комментарий</th>
          </tr></thead><tbody id="biRows"></tbody></table>
        </div>
      </div>
    </div>
    <div class="dlgfoot"><button data-close="dlgProps">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgBatch" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Пакетное преобразование</span><button data-close="dlgBatch">✕</button></div>
    <div class="dlgbody">
      <div class="grid2">
        <div class="span2"><label class="fl">Папка результата</label>
          <div class="row"><input id="outDir"><button class="ghost" data-pick="outDir">…</button></div></div>
        <div><label class="fl">Дата и время (UTC)</label><input id="date" placeholder="2025-06-01 09:00"></div>
        <div><label class="fl">Сдвиг даты, суток</label><input id="shiftDays" placeholder="1 или -1"></div>
        <div><label class="fl">Волокна с номера</label><input id="fiberStart" placeholder="1"></div>
        <div><label class="fl">Кабель</label><input id="cable" placeholder="BN1"></div>
        <div><label class="fl">Прибор из реестра</label><select id="batchOtdrPick"></select></div>
        <div><label class="fl">Кабель из реестра</label><select id="batchCablePick"></select></div>
        <div><label class="fl">Оператор</label><input id="operator"></div>
        <div><label class="fl">Показатель преломления</label><input id="ior" placeholder="1.4680"></div>
        <div><label class="fl">Начало (A)</label><input id="locationA"></div>
        <div><label class="fl">Конец (B)</label><input id="locationB"></div>
        <div><label class="fl">Комментарий</label><input id="comment"></div>
        <div><label class="fl">Импульс, нс</label><input id="mPulse" placeholder="10"></div>
        <div><label class="fl">Время накопления, с</label><input id="mAveraging" placeholder="10"></div>
        <div class="span2"><label class="fl">Шаблон имени файла</label>
          <input id="template" placeholder="{cable}_{fiber}.sor"></div>
      </div>
      <label class="chk" style="margin-top:8px"><input type="checkbox" id="dry"> только план (dry-run)</label>
      <div class="dlgfoot" style="padding:8px 0 0;border:0;background:transparent">
        <button class="primary" id="doTransform">Применить к выбранным</button>
        <button id="doMeasure">Применить параметры измерения</button>
      </div>
    </div>
    <div class="dlgfoot"><button data-close="dlgBatch">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgReports" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Отчёты и документация</span><button data-close="dlgReports">✕</button></div>
    <div class="dlgbody">
      <h3>Excel и CSV</h3>
      <label class="fl">Excel-файл</label>
      <div class="row"><input id="xlsxOut"><button class="ghost" data-pick="xlsx">…</button></div>
      <label class="chk"><input type="checkbox" id="xlsxCharts" checked> Графики в отчёте</label>
      <button class="primary wide" id="doXlsx">Экспорт Excel по выбранным</button>
      <div class="hint">Для больших выборок отключите графики, чтобы уменьшить объём памяти.</div>
      <label class="fl">CSV-файл</label>
      <div class="row"><input id="csvOut"><button class="ghost" data-pick="csv">…</button></div>
      <button class="wide" id="doCsv">Экспорт CSV по выбранным</button>
      <button class="wide" id="doPrintAll">Печать / PDF по выбранным</button>
      <button class="wide" id="openReportOptions">Настройки отчёта…</button>

      <h3>Участок A→B (GPON)</h3>
      <div class="row">
        <span class="lbl">A №</span><input id="spanA" type="number" min="1" value="1" style="width:60px">
        <span class="lbl" id="spanDistAUnit">или км</span><input id="spanADist" type="number" step="0.001" style="width:78px">
        <span class="lbl">B №</span><input id="spanB" type="number" min="2" value="2" style="width:60px">
        <span class="lbl" id="spanDistBUnit">или км</span><input id="spanBDist" type="number" step="0.001" style="width:78px">
      </div>
      <div class="row">
        <input id="spanOut" placeholder="span_report.xlsx">
        <button class="ghost" data-pick="spanOut">…</button>
      </div>
      <button class="wide" id="doSpan">Отчёт по участку в Excel</button>

      <h3>Протокол ВОЛС (РД 45.156-2000)</h3>
      <select id="protoKind" style="width:100%">
        <option value="rd-4">ВОЛС-РД-4 — затухание волокон</option>
        <option value="rd-6">ВОЛС-РД-6 — рефлектометрия</option>
        <option value="pte-8">ВОЛС-ПТЭ-8 — приёмка участка</option>
      </select>
      <div class="row" style="margin-top:4px"><input id="protoOrg" placeholder="Организация"><input id="protoObject" placeholder="Объект / участок"></div>
      <label class="fl">Кабель из реестра</label>
      <div class="row"><select id="protoCablePick"></select><select id="protoWave" title="Длина волны для нормы"><option value="1310">1310 нм</option><option value="1550" selected>1550 нм</option></select></div>
      <div class="row" style="margin-top:4px"><input id="protoCable" placeholder="Кабель"><input id="protoNorm" placeholder="задать по норме" style="width:150px"><span class="hint">дБ/км</span></div>
      <div class="row" style="margin-top:4px"><select id="protoEndLoss" style="width:100%">
        <option value="">потери конечного события: не задано</option>
        <option value="include">потери конечного события: включать в итог</option>
        <option value="exclude">потери конечного события: не включать</option>
      </select></div>
      <div class="row" style="margin-top:4px"><input id="protoOut" placeholder="protocol.html"><button class="ghost" data-pick="protoOut">…</button></div>
      <button class="wide" id="doProtocol">Создать протокол</button>
    </div>
    <div class="dlgfoot"><button data-close="dlgReports">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgReportOptions" hidden>
  <div class="dialog narrow">
    <div class="dlgtitle"><span>Настройки отчёта</span><button data-close="dlgReportOptions">✕</button></div>
    <div class="dlgbody">
      <h3>Включить в отчёт</h3>
      <div class="grid2">
        <label class="chk"><input type="checkbox" id="repFileName" checked> Имя файла</label>
        <label class="chk"><input type="checkbox" id="repWorkInfo" checked> Информация о работе</label>
        <label class="chk"><input type="checkbox" id="repStartEnd" checked> Начало и конец</label>
        <label class="chk"><input type="checkbox" id="repOperator"> Оператор</label>
        <label class="chk"><input type="checkbox" id="repComment" checked> Комментарий</label>
        <label class="chk"><input type="checkbox" id="repThresholds" checked> Пороговые значения</label>
        <label class="chk"><input type="checkbox" id="repCursors"> Информация о курсорах</label>
        <label class="chk"><input type="checkbox" id="repLocalTime" checked> локальное время</label>
      </div>
      <label class="fl">Надпись в начале отчёта</label>
      <input id="repHeader" placeholder="например, ООО «Связь»">
      <label class="fl">Дополнительная информация</label>
      <textarea id="repExtra" rows="2"></textarea>
      <label class="fl">Подпись в конце отчёта</label>
      <input id="repFooter" placeholder="должность, фамилия">
      <label class="fl">Логотип</label>
      <div class="row"><input id="repLogoPath" readonly placeholder="PNG или JPEG"><button data-pick="repLogoPath">…</button><button id="repLogoClear">Убрать</button></div>
      <img id="repLogoPreview" alt="" style="max-height:40px;max-width:220px;display:none;margin-top:4px">
      <div class="hint" style="margin-top:4px">Логотип вставляется в Excel и печать. PNG или JPEG до 4 МБ.</div>
      <div class="row" style="margin-top:10px"><button id="repDefaults">Значения по умолчанию</button></div>
    </div>
    <div class="dlgfoot"><button class="primary" data-close="dlgReportOptions">OK</button><button data-close="dlgReportOptions">Отмена</button></div>
  </div>
</div>

<div class="overlay" id="dlgCreate" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Создание новой рефлектограммы</span><button data-close="dlgCreate">✕</button></div>
    <div class="dlgbody">
      <div class="edits">
        <div><label class="fl">Окно данных, км</label><input id="gRange" value="2"></div>
        <div><label class="fl">Точек</label><input id="gPoints" value="4000"></div>
        <div><label class="fl">Длина волны, нм</label><input id="gWave" value="1310"></div>
        <div><label class="fl">Импульс, нс</label><input id="gPulse" value="10"></div>
        <div><label class="fl">Показатель преломления</label><input id="gIor" value="1.4680"></div>
        <div><label class="fl">Затухание, дБ/км</label><input id="gSlope" value="0.35"></div>
        <div><label class="fl">Прибор из реестра</label><select id="gOtdrPick"></select></div>
        <div><label class="fl">Кабель из реестра</label><select id="gCablePick"></select></div>
        <div><label class="fl">Кабель</label><input id="gCable" value="TEST"></div>
        <div><label class="fl">Волокно</label><input id="gFiber" value="1"></div>
        <div><label class="fl">Оператор</label><input id="gOperator"></div>
        <div><label class="fl">Комментарий</label><input id="gComment" value="Смоделированная трасса"></div>
        <div><label class="fl">Имя файла</label><input id="gName" value="new_trace.sor"></div>
        <div><label class="fl">Папка результата</label>
          <div class="row"><input id="gOutDir" placeholder="куда записать"><button class="ghost" data-pick="gOutDir">…</button></div></div>
      </div>
      <label class="fl" style="margin-top:8px">События: км; потери, дБ; отражение, дБ; комментарий — по одной строке</label>
      <textarea id="gEvents" rows="4" placeholder="0; 0.3; -50; разъём&#10;1.5; 0.25; -60; муфта"></textarea>
      <button class="primary wide" id="doCreate">Создать трассу</button>
      <div class="hint">Созданная трасса — моделирование; используйте её для проверки отчётов и печати.</div>
    </div>
    <div class="dlgfoot"><button data-close="dlgCreate">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgLog" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Журнал</span><button data-close="dlgLog">✕</button></div>
    <div class="dlgbody"><pre id="log"></pre></div>
    <div class="dlgfoot"><button data-close="dlgLog">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgSettings" hidden>
  <div class="dialog narrow">
    <div class="dlgtitle"><span>Настройки</span><button data-close="dlgSettings">✕</button></div>
    <div class="dlgbody">
      <label class="chk"><input type="checkbox" id="setFiles" checked> показывать таблицу файлов</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setLsa"> LSA: линейная аппроксимация наклона</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setRatio"> пропорции графика 4:1 (иначе 1:1)</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setGrid" checked> сетка графика</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setEventMarks" checked> номера событий на графике</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setNavigator" checked> навигатор по трассе</label>
      <label class="fl" for="setUnits" style="margin-top:8px">Единицы длины</label>
      <select id="setUnits"><option value="km">Километры</option><option value="m">Метры</option></select>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setRecalcCrc"> дописывать CRC приборов, которые её не пишут</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" id="setExperimental"> экспериментальные функции (автопоиск событий)</label>
      <div class="hint" id="setExperimentalHint" style="margin-top:4px" hidden>Автопоиск событий — экспериментальная функция: на реальных трассах возможны ложные события и неверный конец волокна. Найденную таблицу событий обязательно проверяет оператор; отчёт не выносит вердикт «годен» или «не годен».</div>
      <label class="chk" id="setKeepPrevRow" style="margin-top:6px"><input type="checkbox" id="setKeepPrev"> хранить предыдущую версию после обновления</label>
      <div class="hint" id="setKeepPrevHint" style="margin-top:4px">Если выключено, каталоги старых версий удаляются при следующем запуске.</div>
      <h3>Пороги событий</h3>
      <label class="chk"><input type="checkbox" id="setEventLimits"> отмечать события, превышающие пороги</label>
      <table class="limits">
        <thead><tr><th>Длина волны</th><th>Сварка, дБ</th><th>Отражение, дБ</th></tr></thead>
        <tbody>
          <tr><th>1310 нм</th><td><input id="thSplice1310" value="0.20" inputmode="decimal"></td><td><input id="thRefl1310" value="-50" inputmode="decimal"></td></tr>
          <tr><th>1550 нм</th><td><input id="thSplice1550" value="0.20" inputmode="decimal"></td><td><input id="thRefl1550" value="-50" inputmode="decimal"></td></tr>
          <tr><th>Другое</th><td><input id="thSpliceOther" value="0.20" inputmode="decimal"></td><td><input id="thReflOther" value="-50" inputmode="decimal"></td></tr>
        </tbody>
      </table>
      <div class="row" style="margin-top:6px"><button id="thDefaults">Значения по умолчанию</button></div>
      <div class="hint" style="margin-top:4px">Отражение задаётся отрицательным (например, −50 дБ): событие отмечается, если отражение сильнее порога.</div>
      <label class="fl" for="setLang" style="margin-top:10px">Язык / Language</label>
      <select id="setLang"><option value="ru">Русский</option><option value="en">English</option></select>
      <div class="row" style="margin-top:10px"><button id="setReset">Сбросить сохранённые поля</button></div>
      <div class="hint" style="margin-top:8px">Настройки интерфейса хранятся локально в профиле приложения. Язык применяется сразу после перезагрузки страницы.</div>
    </div>
    <div class="dlgfoot"><button data-close="dlgSettings">Закрыть</button></div>
  </div>
</div>

<div class="overlay" id="dlgRegistries" hidden>
  <div class="dialog">
    <div class="dlgtitle"><span>Реестры OTDR и кабелей</span><button data-close="dlgRegistries">✕</button></div>
    <div class="dlgbody">
      <h3>Реестр OTDR</h3>
      <div class="grid2">
        <div><label class="fl">Производитель</label><input id="regOtdrMaker" placeholder="EXFO"></div>
        <div><label class="fl">Модель</label><input id="regOtdrModel" placeholder="FTB-200"></div>
        <div><label class="fl">Длина волны, нм</label><input id="regOtdrWave" type="number" min="800" max="1700" value="1550"></div>
        <div><label class="fl">Показатель преломления</label><input id="regOtdrIor" type="number" step="0.0001" min="1" max="2" value="1.4682"></div>
      </div>
      <div class="row" style="margin-top:6px"><button class="primary" id="regOtdrAdd">Добавить прибор</button></div>
      <div class="evtable" style="max-height:150px">
        <table><thead><tr>
          <th>Производитель</th><th>Модель</th><th class="r">Длина волны, нм</th><th class="r">Показатель преломления</th><th>Источник</th><th></th>
        </tr></thead><tbody id="regOtdrRows"></tbody></table>
      </div>
      <h3 style="margin-top:12px">Реестр кабелей</h3>
      <div class="grid2">
        <div><label class="fl">Марка</label><input id="regCableBrand" placeholder="Generic G.652D"></div>
        <div><label class="fl">Производитель</label><input id="regCableMaker"></div>
        <div><label class="fl">Тип волокна</label><input id="regCableFiber" placeholder="G.652D"></div>
        <div><label class="fl">Затухание 1310, дБ/км</label><input id="regCable1310" type="number" step="0.001" min="0" max="10" value="0.35"></div>
        <div><label class="fl">Затухание 1550, дБ/км</label><input id="regCable1550" type="number" step="0.001" min="0" max="10" value="0.21"></div>
        <div><label class="fl">Показатель преломления</label><input id="regCableIor" type="number" step="0.0001" min="1" max="2" value="1.4682"></div>
      </div>
      <div class="row" style="margin-top:6px"><button class="primary" id="regCableAdd">Добавить кабель</button></div>
      <div class="evtable" style="max-height:150px">
        <table><thead><tr>
          <th>Марка</th><th>Производитель</th><th>Тип волокна</th><th class="r">1310, дБ/км</th><th class="r">1550, дБ/км</th><th class="r">Показатель преломления</th><th>Источник</th><th></th>
        </tr></thead><tbody id="regCableRows"></tbody></table>
      </div>
      <div class="row" style="margin-top:10px">
        <button id="regExport">Экспорт JSON…</button>
        <button id="regImport">Импорт JSON…</button>
        <button id="regClear">Удалить мои записи</button>
        <input type="file" id="regImportFile" accept="application/json,.json" hidden>
      </div>
      <div class="hint">Встроенные записи изменить нельзя. Свои записи хранятся в профиле приложения и не попадают в файлы трасс.</div>
    </div>
    <div class="dlgfoot"><button data-close="dlgRegistries">Закрыть</button></div>
  </div>
</div>

<div id="printArea"></div>
<div id="dropHint" hidden><div>Отпустите файлы или папку с трассами</div></div>
<script nonce="__NONCE__">
var OTDR_PRESETS = ${JSON.stringify(OTDR_PRESETS)};
var CABLE_PRESETS = ${JSON.stringify(CABLE_PRESETS)};
var CHART_HINT_TRACES = ${CHART_HINT_TRACES};
var rows = [], selected = new Set();
var TOKEN = new URLSearchParams(location.search).get("token") || "";
function $(s) { return document.querySelector(s); }
function log(msg, cls) {
  var p = $("#log"), d = document.createElement("div");
  d.className = cls || "";
  d.textContent = msg;
  p.appendChild(d);
  p.scrollTop = p.scrollHeight;
}
function busy(on) {
  document.querySelectorAll("button").forEach(function (b) { b.disabled = on; });
  document.body.classList.toggle("busy", on);
}
async function api(path, body) {
  var r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-openstv-token": TOKEN }, body: JSON.stringify(body || {}) });
  var j = {};
  try { j = await r.json(); } catch (e) {}
  if (!r.ok) {
    var err = new Error(j.error || ("HTTP " + r.status));
    err.code = j.code || "";
    throw err;
  }
  return j;
}
function p2(n) { return String(n).padStart(2, "0"); }
function crcShort(state) {
  if (state === "ok-ccitt-false") return "OK (стандартная)";
  if (state === "ok-xmodem") return "OK (XMODEM)";
  if (state === "ok-exfo") return "OK (EXFO)";
  if (state === "not-written") return "не записана";
  if (state === "unverified") return "не подтв.";
  return "—";
}
function crcText(p) {
  if (p && p.checksumText) return p.checksumText;
  var state = p && p.checksumState;
  if (state === "ok-ccitt-false") return "CRC OK (стандартная)";
  if (state === "ok-xmodem") return "CRC OK (XMODEM)";
  if (state === "ok-exfo") return "CRC OK (EXFO)";
  if (state === "not-written") return "CRC не записана прибором";
  if (state === "unverified") return "CRC не подтверждена (вендорская)";
  if (state === "missing") return "CRC отсутствует";
  return "—";
}
function logCrcRecalculated(j) {
  if (j && j.crcWarning) log(j.crcWarning, "warn");
}
function fmtDate(iso, local) {
  var d = new Date(iso);
  if (local) {
    return p2(d.getDate()) + "." + p2(d.getMonth() + 1) + "." + d.getFullYear() + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
  }
  return p2(d.getUTCDate()) + "." + p2(d.getUTCMonth() + 1) + "." + d.getUTCFullYear() + " " + p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes());
}
function selectedFiles() { return rows.filter(function (r) { return selected.has(r.path); }).map(function (r) { return r.path; }); }

function render() {
  var tb = $("#tbody");
  tb.textContent = "";
  rows.forEach(function (r) {
    var tr = document.createElement("tr");
    if (selected.has(r.path)) tr.className = "sel";
    var td = document.createElement("td");
    td.className = "c";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selected.has(r.path);
    cb.addEventListener("change", function () {
      if (cb.checked) selected.add(r.path); else selected.delete(r.path);
      tr.classList.toggle("sel", cb.checked);
      $("#all").checked = selected.size === rows.length;
    });
    td.appendChild(cb);
    tr.appendChild(td);
    [r.file, r.rangeKm].forEach(function (v, i) {
      var c = document.createElement("td");
      if (i === 1) c.className = "r";
      c.textContent = v;
      if (i === 0) c.title = r.file;
      tr.appendChild(c);
    });
    var crc = document.createElement("td");
    crc.textContent = crcShort(r.crc);
    crc.title = crc.textContent;
    if (r.integrity === "broken") crc.className = "bad";
    tr.appendChild(crc);
    tr.title = r.file;
    tr.addEventListener("click", function (e) {
      if (e.target && e.target.tagName === "INPUT") return;
      openTrace(r.path);
    });
    tb.appendChild(tr);
  });
  $("#all").checked = rows.length > 0 && selected.size === rows.length;
  $("#statusInfo").textContent = "Файлов: " + rows.length + " · выбрано: " + selected.size;
}

// ---- просмотр рефлектограммы ----
var view = null;
var editMode = false;
var pendingEdits = [];
var CH = { w: 1000, h: 340, l: 62, r: 18, t: 26, b: 36 };

// The view/report unit switch only affects how distances are shown; SOR data,
// the edit form and the API always stay in metres/kilometres.
function units() {
  var el = $("#setUnits");
  return el && el.value === "m" ? "m" : "km";
}
function fmtDist(m) {
  if (m == null || !isFinite(m)) return "—";
  return units() === "m" ? m.toFixed(2) + " м" : (m / 1000).toFixed(3) + " км";
}
// Table cells follow the column header, which already names the unit.
function fmtNum(m, digits) {
  if (m == null || !isFinite(m)) return "—";
  if (units() === "m") return m.toFixed(digits == null ? 2 : digits);
  return (m / 1000).toFixed(digits == null ? 3 : Math.max(3, digits));
}
function distInput(m) {
  return units() === "m" ? m.toFixed(2) : (m / 1000).toFixed(3);
}
function distInputToM(value) {
  var n = parseFloat(String(value).replace(",", "."));
  if (!isFinite(n)) return NaN;
  return units() === "m" ? n : n * 1000;
}
function distHead() {
  return units() === "m" ? "Дистанция, м" : "Дистанция, км";
}
function dbText(v, digits) { return v == null ? "—" : Number(v).toFixed(digits); }

function viewRange() {
  var maxM = view.data.rangeM || 1;
  var z0 = view.z0 == null ? 0 : view.z0;
  var z1 = view.z1 == null ? maxM : view.z1;
  if (z1 - z0 < 0.5) z1 = z0 + 0.5;
  return { x0: z0, x1: z1 };
}

function sampleAt(m) {
  var s = view.data.samples, xs = s.x, ys = s.y, hi = xs.length - 1;
  if (!xs.length) return null;
  if (m <= xs[0]) return ys[0];
  if (m >= xs[hi]) return ys[hi];
  var lo = 0;
  while (hi - lo > 1) {
    var mid = (lo + hi) >> 1;
    if (xs[mid] <= m) lo = mid; else hi = mid;
  }
  var t = (m - xs[lo]) / ((xs[hi] - xs[lo]) || 1);
  return ys[lo] + (ys[hi] - ys[lo]) * t;
}

function yBounds(rr) {
  var s = view.data.samples, xs = s.x, ys = s.y;
  var ymin = Infinity, ymax = -Infinity, i;
  for (i = 0; i < xs.length; i++) {
    if (xs[i] < rr.x0 - 1 || xs[i] > rr.x1 + 1) continue;
    if (ys[i] < ymin) ymin = ys[i];
    if (ys[i] > ymax) ymax = ys[i];
  }
  if (!isFinite(ymin)) { ymin = 0; ymax = 1; }
  if (ymax - ymin < 0.2) { var c0 = (ymin + ymax) / 2; ymin = c0 - 0.1; ymax = c0 + 0.1; }
  var pad = (ymax - ymin) * 0.08;
  return { ymin: ymin - pad, ymax: ymax + pad };
}

function chartSvg(rr) {
  var d = view.data, s = d.samples, xs = s.x, ys = s.y;
  var w = CH.w, h = CH.h, L = CH.l, R = CH.r, T = CH.t, B = CH.b;
  var bounds = yBounds(rr), ymin = bounds.ymin, ymax = bounds.ymax, i;
  function X(m) { return L + (m - rr.x0) / (rr.x1 - rr.x0) * (w - L - R); }
  // dB level: higher value = stronger signal = higher on the chart.
  function Y(v) { return T + (ymax - v) / (ymax - ymin) * (h - T - B); }
  var o = [];
  o.push('<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#ffffff"/>');

  // Plot frame and grid. The frame and tick labels stay; only the grey grid
  // lines can be switched off in settings.
  var showGrid = !$("#setGrid") || $("#setGrid").checked;
  o.push('<rect x="' + L + '" y="' + T + '" width="' + (w - L - R) + '" height="' + (h - T - B) + '" fill="none" stroke="#9a9a9a"/>');
  for (i = 0; i <= 5; i++) {
    var tx = rr.x0 + (rr.x1 - rr.x0) * i / 5, px = X(tx);
    if (showGrid) o.push('<line x1="' + px.toFixed(1) + '" y1="' + T + '" x2="' + px.toFixed(1) + '" y2="' + (h - B) + '" stroke="#dfdfdf"/>');
    var label = units() === "m"
      ? (rr.x1 - rr.x0 >= 2000 ? Math.round(tx) + "" : tx.toFixed(0))
      : (tx / 1000).toFixed(rr.x1 - rr.x0 >= 2000 ? 2 : 3);
    o.push('<text x="' + px.toFixed(1) + '" y="' + (h - B + 14) + '" font-size="11" fill="#333" text-anchor="middle">' + label + '</text>');
  }
  for (i = 0; i <= 4; i++) {
    var vy = ymin + (ymax - ymin) * i / 4, py = Y(vy);
    if (showGrid) o.push('<line x1="' + L + '" y1="' + py.toFixed(1) + '" x2="' + (w - R) + '" y2="' + py.toFixed(1) + '" stroke="#dfdfdf"/>');
    var dbLabelY = Math.max(10, T - 14);
    // Keep the top tick clear of the "dB" caption: the caption sits above the
    // plot, so the top numeric label is omitted when the gap is too small for
    // two 11 px lines.
    if (i === 4 && py + 4 - dbLabelY < 30) continue;
    o.push('<text x="' + (L - 6) + '" y="' + (py + 4).toFixed(1) + '" font-size="11" fill="#333" text-anchor="end">' + vy.toFixed(2) + '</text>');
  }
  o.push('<text x="' + (w - R) + '" y="' + (h - 5) + '" font-size="10" fill="#555" text-anchor="end">' + (units() === "m" ? "м" : "км") + '</text>');
  o.push('<text x="' + (L - 6) + '" y="' + Math.max(10, T - 14) + '" font-size="10" fill="#555" text-anchor="end">дБ</text>');

  // Full trace in black; the A..B span is drawn green on top.
  var parts = [], span = [];
  var aM = Math.min(view.A, view.B), bM = Math.max(view.A, view.B);
  for (i = 0; i < xs.length; i++) {
    if (xs[i] < rr.x0 || xs[i] > rr.x1) continue;
    var seg = (parts.length ? "L" : "M") + X(xs[i]).toFixed(1) + " " + Y(ys[i]).toFixed(1);
    parts.push(seg);
    if (xs[i] >= aM && xs[i] <= bM) span.push(seg);
  }
  if (parts.length) {
    o.push('<path d="' + parts.join("") + '" fill="none" stroke="#111" stroke-width="1" stroke-linejoin="round"/>');
  }
  if (span.length > 1) {
    o.push('<path d="' + span.join("") + '" fill="none" stroke="#00b050" stroke-width="2" stroke-linejoin="round"/>');
  }

  // Event marks: short red ticks and number. Events above the acceptance
  // thresholds are drawn thicker and orange.
  var showMarks = !$("#setEventMarks") || $("#setEventMarks").checked;
  var th = thresholdsFor(d.params.wavelengthNm);
  if (showMarks) d.events.forEach(function (ev) {
    if (ev.distanceM < rr.x0 || ev.distanceM > rr.x1) return;
    var ex = X(ev.distanceM);
    var over = !!eventExceeds(ev, th);
    var color = over ? "#e36c0a" : "#c00000";
    var width = over ? 2.5 : 1.5;
    o.push('<line x1="' + ex.toFixed(1) + '" y1="' + (T + 2) + '" x2="' + ex.toFixed(1) + '" y2="' + (T + 16) + '" stroke="' + color + '" stroke-width="' + width + '"/>');
    o.push('<line x1="' + ex.toFixed(1) + '" y1="' + (h - B - 16) + '" x2="' + ex.toFixed(1) + '" y2="' + (h - B - 2) + '" stroke="' + color + '" stroke-width="' + width + '"/>');
    o.push('<text x="' + (ex + 3).toFixed(1) + '" y="' + (T + 13) + '" font-size="10" fill="' + color + '">' + ev.number + '</text>');
  });

  if (view.back) {
    var bs = view.back.samples, bparts = [];
    var backRange = view.back.rangeM || view.data.rangeM || 1;
    for (i = 0; i < bs.x.length; i++) {
      var bx = backRange - bs.x[i];
      if (bx < rr.x0 || bx > rr.x1) continue;
      bparts.push((bparts.length ? "L" : "M") + X(bx).toFixed(1) + " " + Y(bs.y[i]).toFixed(1));
    }
    if (bparts.length) {
      o.push('<path d="' + bparts.join("") + '" fill="none" stroke="#7030a0" stroke-width="1" stroke-linejoin="round" opacity="0.9"/>');
    }
  }

  if (!rr.hideCursors) {
    o.push(cursorMark("A", view.A, rr, X, T, h - B, "#d00000"));
    o.push(cursorMark("B", view.B, rr, X, T, h - B, "#0000d0"));
  }

  return o.join("");
}

function cursorMark(label, m, rr, X, T, B, color) {
  var x = X(Math.max(rr.x0, Math.min(rr.x1, m)));
  var o = [];
  o.push('<line x1="' + x.toFixed(1) + '" y1="' + T + '" x2="' + x.toFixed(1) + '" y2="' + B + '" stroke="' + color + '" stroke-width="1"/>');
  o.push('<path d="M' + (x - 4).toFixed(1) + ' ' + T + ' L' + (x + 4).toFixed(1) + ' ' + T + ' L' + x.toFixed(1) + ' ' + (T + 7) + ' Z" fill="' + color + '"/>');
  return o.join("");
}

// Navigator: a thin overview of the whole trace with a draggable window that
// shows the visible range. It is drawn under the chart and mirrors zoom and
// cursor movement; dragging the window pans, the wheel zooms, a double click
// resets the zoom.
var NAV = { w: 0, l: 8, r: 8, t: 4, b: 14 };
function navVisible() {
  return !!view && (!$("#setNavigator") || $("#setNavigator").checked);
}
function navPoint(evt) {
  var svg = $("#nav"), r = svg.getBoundingClientRect(), maxM = view.data.rangeM || 1;
  var vx = (evt.clientX - r.left) / (r.width || 1) * (NAV.w || 1);
  return Math.max(0, Math.min(maxM, (vx - NAV.l) / ((NAV.w - NAV.l - NAV.r) || 1) * maxM));
}
function renderNav() {
  var wrap = $("#navWrap"), svg = $("#nav");
  if (!wrap || !svg) return;
  if (!navVisible()) { wrap.hidden = true; return; }
  wrap.hidden = false;
  var d = view.data, s = d.samples, xs = s.x, ys = s.y;
  var w = Math.max(240, (wrap.clientWidth || 600) - 4);
  var h = Math.max(28, (wrap.clientHeight || 46) - 4);
  var L = NAV.l, R = NAV.r, T = NAV.t, B = NAV.b;
  NAV.w = w;
  var maxM = d.rangeM || xs[xs.length - 1] || 1;
  function X(m) { return L + m / maxM * (w - L - R); }
  var o = ['<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#fbfbfb"/>'];
  if (xs.length > 1) {
    var ymin = Infinity, ymax = -Infinity, i;
    for (i = 0; i < xs.length; i++) {
      if (ys[i] < ymin) ymin = ys[i];
      if (ys[i] > ymax) ymax = ys[i];
    }
    if (!(ymax > ymin)) { ymin = 0; ymax = 1; }
    function Y(v) { return T + (ymax - v) / (ymax - ymin) * (h - T - B); }
    var step = Math.max(1, Math.floor(xs.length / 400));
    var pts = [];
    for (i = 0; i < xs.length; i += step) {
      pts.push(X(xs[i]).toFixed(1) + "," + Y(ys[i]).toFixed(1));
    }
    pts.push(X(xs[xs.length - 1]).toFixed(1) + "," + Y(ys[ys.length - 1]).toFixed(1));
    o.push('<polyline points="' + pts.join(" ") + '" fill="none" stroke="#555" stroke-width="0.8"/>');
  }
  o.push('<rect x="' + L + '" y="' + T + '" width="' + (w - L - R) + '" height="' + (h - T - B) + '" fill="none" stroke="#b0b0b0"/>');
  var rr = viewRange();
  var vx0 = X(rr.x0), vx1 = X(rr.x1);
  o.push('<rect x="' + vx0.toFixed(1) + '" y="' + T + '" width="' + Math.max(1, vx1 - vx0).toFixed(1) + '" height="' + (h - T - B) + '" fill="rgba(0,120,215,0.12)" stroke="#0078d7" stroke-width="1"/>');
  // Cursors are thin lines so the navigator matches the main chart.
  [["A", view.A, "#d00000"], ["B", view.B, "#0000d0"]].forEach(function (c) {
    var x = X(Math.max(0, Math.min(maxM, c[1])));
    o.push('<line x1="' + x.toFixed(1) + '" y1="' + T + '" x2="' + x.toFixed(1) + '" y2="' + (h - B) + '" stroke="' + c[2] + '" stroke-width="1"/>');
  });
  o.push('<text x="' + L + '" y="' + (h - 3) + '" font-size="9" fill="#666">0</text>');
  o.push('<text x="' + (w - R) + '" y="' + (h - 3) + '" font-size="9" fill="#666" text-anchor="end">' + fmtDist(maxM) + '</text>');
  svg.setAttribute("viewBox", "0 0 " + w + " " + h);
  svg.innerHTML = o.join("");
}

$("#nav").addEventListener("mousedown", function (e) {
  if (!view) return;
  var m = navPoint(e), rr = viewRange(), maxM = view.data.rangeM || 1;
  var span = rr.x1 - rr.x0;
  if (m < rr.x0 || m > rr.x1) {
    var n0 = Math.max(0, Math.min(maxM - span, m - span / 2));
    view.z0 = n0;
    view.z1 = n0 + span;
  }
  view.navDrag = { m: m, x0: viewRange().x0, x1: viewRange().x1 };
  $("#nav").classList.add("dragging");
  renderChart();
  e.preventDefault();
});
window.addEventListener("mousemove", function (e) {
  if (!view || !view.navDrag) return;
  var m = navPoint(e), maxM = view.data.rangeM || 1;
  var span = view.navDrag.x1 - view.navDrag.x0;
  var n0 = Math.max(0, Math.min(maxM - span, view.navDrag.x0 + (m - view.navDrag.m)));
  view.z0 = n0;
  view.z1 = n0 + span;
  renderChart();
});
window.addEventListener("mouseup", function () {
  if (!view || !view.navDrag) return;
  view.navDrag = null;
  $("#nav").classList.remove("dragging");
});
$("#nav").addEventListener("wheel", function (e) {
  if (!view) return;
  e.preventDefault();
  var rr = viewRange(), maxM = view.data.rangeM || rr.x1;
  var c = navPoint(e);
  var factor = e.deltaY > 0 ? 1.25 : 0.8;
  var n0 = Math.max(0, c - (c - rr.x0) * factor);
  var n1 = Math.min(maxM, c + (rr.x1 - c) * factor);
  if (n1 - n0 >= 0.5) { view.z0 = n0; view.z1 = n1; renderChart(); }
}, { passive: false });
$("#nav").addEventListener("dblclick", function () {
  if (!view) return;
  view.z0 = null; view.z1 = null; renderChart();
});

function lsaSlope() {
  var s = view.data.samples, xs = s.x, ys = s.y;
  var a = Math.min(view.A, view.B), b = Math.max(view.A, view.B);
  var n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (var i = 0; i < xs.length; i++) {
    if (xs[i] < a || xs[i] > b) continue;
    n++; sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i];
  }
  if (n < 3) return null;
  var den = n * sxx - sx * sx;
  if (!den) return null;
  var k = (n * sxy - sx * sy) / den; // dB per metre, negative because level falls
  return -k * 1000; // dB per km, positive loss
}

function updateReadout() {
  var a = sampleAt(view.A), b = sampleAt(view.B);
  if (a == null || b == null) { $("#vReadout").textContent = ""; return; }
  var dist = Math.abs(view.B - view.A);
  var text =
    "Курсоры: A: " + fmtDist(view.A) + " " + a.toFixed(3) + " дБ | " +
    "B: " + fmtDist(view.B) + " " + b.toFixed(3) + " дБ | " +
    "B-A: " + fmtDist(view.B - view.A) + " " + (b - a).toFixed(3) + " дБ";
  if ($("#lsa").checked) {
    var slope = lsaSlope();
    text += " | LSA: " + (slope == null ? "—" : slope.toFixed(3) + " дБ/км");
  }
  $("#vReadout").textContent = text;
  if ($("#vToolsHint")) $("#vToolsHint").textContent = "операции применяются к участку A…B (" + fmtDist(dist) + ")";
}

function renderChart() {
  var area = $("#chart").parentNode;
  var w = Math.max(320, (area.clientWidth || 900) - 4);
  var h = Math.max(160, (area.clientHeight || 320) - 4);
  CH.w = w;
  CH.h = h;
  var svg = $("#chart");
  svg.setAttribute("viewBox", "0 0 " + w + " " + h);
  svg.innerHTML = chartSvg(viewRange());
  renderNav();
  updateReadout();
}

// Panel sizes are kept in pixels: extra width and height always go to the
// chart. The clamps below run on every window resize and fullscreen change, so
// a restored window cannot leave a panel outside the viewport.
var PANEL_MIN = 180, CENTER_MIN = 320, CHART_MIN = 160, EVENTS_MIN = 110;
var panelSizes = { left: 0, right: 0, events: 0 };

function pxWidth(el, fallback) {
  if (!el) return fallback;
  var w = parseFloat(window.getComputedStyle(el).width);
  return isFinite(w) && w > 0 ? w : fallback;
}

function clampSide(which, value) {
  var work = $("#work");
  var total = (work && work.clientWidth) || window.innerWidth || 1024;
  var other = which === "left" ? panelSizes.right : panelSizes.left;
  var max = Math.max(PANEL_MIN, Math.min(total * 0.4, total - CENTER_MIN - other - 10));
  return Math.round(Math.max(PANEL_MIN, Math.min(max, value)));
}

function maxEventsHeight() {
  var viewer = $("#viewerCard"), nav = $("#navWrap"), head = $(".viewhead");
  if (!viewer || viewer.hidden) return Math.max(EVENTS_MIN, panelSizes.events || 184);
  var used = (head ? head.offsetHeight : 24) + (nav && !nav.hidden ? nav.offsetHeight : 0);
  return Math.max(EVENTS_MIN, (viewer.clientHeight || 0) - used - CHART_MIN - 5);
}

function clampEvents(value) {
  var max = maxEventsHeight();
  return Math.round(Math.max(EVENTS_MIN, Math.min(max, value)));
}

function applyPanelSizes() {
  var files = $("#filesPane"), side = $(".side"), events = $(".eventarea");
  if (!files || !side) return;
  if (!panelSizes.left) panelSizes.left = pxWidth(files, 284);
  if (!panelSizes.right) panelSizes.right = pxWidth(side, 300);
  if (!panelSizes.events) panelSizes.events = pxWidth(events, 184);
  panelSizes.left = clampSide("left", panelSizes.left);
  panelSizes.right = clampSide("right", panelSizes.right);
  files.style.width = panelSizes.left + "px";
  side.style.width = panelSizes.right + "px";
  if (events) {
    panelSizes.events = clampEvents(panelSizes.events);
    events.style.height = panelSizes.events + "px";
  }
}

var chartRaf = 0;
function scheduleChart() {
  if (chartRaf) return;
  chartRaf = requestAnimationFrame(function () {
    chartRaf = 0;
    if (view) renderChart();
  });
}

function relayout() {
  applyPanelSizes();
  scheduleChart();
}

function bindResizer(el, kind) {
  if (!el) return;
  el.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    var startX = e.clientX, startY = e.clientY;
    var startLeft = panelSizes.left, startRight = panelSizes.right, startEvents = panelSizes.events;
    var active = true;
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    document.body.classList.add(kind === "events" ? "resizing-row" : "resizing-col");

    function move(ev) {
      if (!active) return;
      if (kind === "left") panelSizes.left = clampSide("left", startLeft + ev.clientX - startX);
      else if (kind === "right") panelSizes.right = clampSide("right", startRight - (ev.clientX - startX));
      else panelSizes.events = clampEvents(startEvents - (ev.clientY - startY));
      applyPanelSizes();
      scheduleChart();
    }
    function cleanup() {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("lostpointercapture", end);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("blur", end);
    }
    function end() {
      if (!active) return;
      active = false;
      cleanup();
      try { el.releasePointerCapture(e.pointerId); } catch (err) {}
      document.body.classList.remove("resizing-row", "resizing-col");
      applyPanelSizes();
      scheduleChart();
    }
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("blur", end);
  });
  el.addEventListener("dblclick", function () {
    if (kind === "left") panelSizes.left = 284;
    else if (kind === "right") panelSizes.right = 300;
    else panelSizes.events = 184;
    relayout();
  });
}
bindResizer($("#resizeFiles"), "left");
bindResizer($("#resizeSide"), "right");
bindResizer($("#resizeEvents"), "events");

// ResizeObserver fires after the CSS layout, which is exactly what maximize,
// unmaximize and F11 need: the old canvas size is gone before the redraw.
if (typeof ResizeObserver !== "undefined") {
  var roLayout = new ResizeObserver(function () { relayout(); });
  [$("#work"), $("#viewerCard")].forEach(function (el) {
    if (el) roLayout.observe(el);
  });
  var roChart = new ResizeObserver(function () { scheduleChart(); });
  [$(".chartarea"), $("#navWrap")].forEach(function (el) {
    if (el) roChart.observe(el);
  });
}
window.addEventListener("resize", relayout);
document.addEventListener("fullscreenchange", relayout);
window.addEventListener("orientationchange", relayout);
applyPanelSizes();

function renderParams(d) {
  var p = d.params;
  var items = [
    ["Файл", d.name],
    ["Дата измерения", fmtDate(p.date, !!($("#repLocalTime") && $("#repLocalTime").checked))],
    ["Длина волны", p.wavelengthNm + " нм"],
    ["Импульс", p.pulseNs.join(" / ") + " нс"],
    ["Длина окна данных", fmtDist(d.rangeM)],
    ["Длина по данным прибора (n)", d.fiberLengthM == null ? "не найдена" : fmtDist(d.fiberLengthM)],
    ["Число точек", d.points],
    ["Разрешение", (d.resolutionM * 1000).toFixed(0) + " мм"],
    ["Показатель преломления", p.ior.toFixed(4)],
    ["Накоплений", p.numAverages],
    ["Время накопления", p.averagingTimeS ? p.averagingTimeS.toFixed(1) + " с" : "—"],
    ["Полные потери", p.mainLossDb == null ? "—" : p.mainLossDb.toFixed(3) + " дБ"],
    ["Сводка прибора", p.summaryStale
      ? p.summaryNotice
      : p.instrumentLossDb == null
        ? "сводка прибором не записана"
        : "приборная, без правок"],
    ["Прибор", [p.supplier, p.otdr].filter(function (v) { return v && v.trim(); }).join(" ") || "—"],
    ["Серийный номер", p.otdrSerial || "—"],
    ["ПО", p.software || "—"],
    ["Формат", "Bellcore v" + d.format],
    ["CRC", crcText(p)],
    ["Целостность", p.integrityText || "—"],
    ["Кабель", p.cable || "—"],
    ["Волокно", p.fiber || "—"],
    ["Оператор", p.operator || "—"],
    ["Начало (A)", p.locationA || "—"],
    ["Конец (B)", p.locationB || "—"],
    ["Комментарий", p.comment || "—"]
  ];
  var th = thresholdsFor(p.wavelengthNm);
  if (th) {
    items.push(["Порог сварки", th.splice == null ? "—" : th.splice.toFixed(3) + " дБ"]);
    items.push(["Порог отражения", th.reflection == null ? "—" : th.reflection.toFixed(1) + " дБ"]);
  }
  var box = $("#vParams");
  box.textContent = "";
  var table = document.createElement("table");
  var body = document.createElement("tbody");
  items.forEach(function (kv) {
    var tr = document.createElement("tr");
    var k = document.createElement("td");
    k.className = "k";
    k.textContent = kv[0];
    var v = document.createElement("td");
    v.className = "v";
    v.textContent = String(kv[1]);
    v.title = String(kv[1]);
    tr.appendChild(k);
    tr.appendChild(v);
    body.appendChild(tr);
  });
  table.appendChild(body);
  box.appendChild(table);
}

var selEvent = null;

function fillEventForm(ev) {
  selEvent = ev ? ev.number : null;
  var distLabel = $("#evDistLabel");
  if (distLabel) distLabel.textContent = units() === "m" ? "Расстояние, м" : "Расстояние, км";
  if (ev) {
    $("#evDist").value = distInput(ev.distanceM);
    $("#evLoss").value = ev.spliceLossDb == null ? "" : ev.spliceLossDb.toFixed(3);
    $("#evRefl").value = ev.reflectionLossDb == null ? "" : ev.reflectionLossDb.toFixed(1);
    $("#evSlope").value = ev.slopeDbPerKm == null ? "" : ev.slopeDbPerKm.toFixed(3);
    $("#evType").value = ev.reflectionLossDb < 0 ? "reflection" : "loss";
    $("#evComment").value = ev.comment || "";
    $("#evSel").textContent = "выбрано событие №" + ev.number;
    if ($("#evSelDlg")) $("#evSelDlg").textContent = "выбрано событие №" + ev.number;
  } else {
    $("#evSel").textContent = "новое событие";
    if ($("#evSelDlg")) $("#evSelDlg").textContent = "новое событие";
  }
}

function eventPayload() {
  return {
    distanceM: distInputToM($("#evDist").value),
    spliceLossDb: parseFloat(String($("#evLoss").value).replace(",", ".")) || 0,
    reflectionLossDb: parseFloat(String($("#evRefl").value).replace(",", ".")) || 0,
    slopeDbPerKm: parseFloat(String($("#evSlope").value).replace(",", ".")) || 0,
    type: $("#evType").value,
    comment: $("#evComment").value.trim()
  };
}

async function applyEvent(action) {
  if (!view) return;
  if ((action === "update" || action === "delete") && selEvent == null) {
    log("Сначала выберите событие в таблице", "err");
    return;
  }
  if (action === "delete" && !confirm("Удалить событие №" + selEvent + "?")) return;
  busy(true);
  try {
    var j = await api("/api/event", {
      file: view.path,
      action: action,
      index: selEvent,
      event: eventPayload(),
      outDir: $("#tOutDir").value.trim()
    });
    log(
      "События сохранены: " + j.out + " · всего " + j.events +
        (j.totalsPreserved ? " · сводка прибора не пересчитана" : ""),
      "ok"
    );
    logCrcRecalculated(j);
    var keep = selEvent;
    await openTrace(j.out);
    selEvent = keep;
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

function eventIcon(ev) {
  if (ev.reflectionLossDb < -30) return "↯";
  if (ev.spliceLossDb >= 1) return "⌐";
  return "↳";
}

// Thresholds are a view setting: the trace itself is never changed. The
// reflection limit is negative dB, as in FxdParams (-50 means a reflection
// stronger than -50 dB is flagged).
var THRESHOLD_BANDS = ["1310", "1550", "other"];
function thresholdBand(nm) {
  var n = Number(nm);
  if (Math.abs(n - 1310) <= 50) return "1310";
  if (Math.abs(n - 1550) <= 50) return "1550";
  return "other";
}
function limitsEnabled() {
  return !!($("#setEventLimits") && $("#setEventLimits").checked);
}
function thresholdNumber(id) {
  var el = $("#" + id);
  if (!el) return null;
  var v = parseFloat(String(el.value).replace(",", "."));
  return isFinite(v) ? v : null;
}
function thresholdsFor(nm) {
  if (!limitsEnabled()) return null;
  var band = thresholdBand(nm);
  var suffix = band === "other" ? "Other" : band;
  return {
    band: band,
    splice: thresholdNumber("thSplice" + suffix),
    reflection: thresholdNumber("thRefl" + suffix)
  };
}
function eventExceeds(ev, th) {
  if (!th) return null;
  var reasons = [];
  if (th.splice != null && ev.spliceLossDb != null && ev.spliceLossDb > th.splice) reasons.push("сварка");
  if (th.reflection != null && ev.reflectionLossDb != null && ev.reflectionLossDb > th.reflection) reasons.push("отражение");
  return reasons.length ? reasons : null;
}
function thresholdPayload() {
  if (!limitsEnabled()) return null;
  if ($("#repThresholds") && !$("#repThresholds").checked) return null;
  var bands = {};
  THRESHOLD_BANDS.forEach(function (band) {
    var suffix = band === "other" ? "Other" : band;
    bands[band] = {
      spliceDb: thresholdNumber("thSplice" + suffix),
      reflectionDb: thresholdNumber("thRefl" + suffix)
    };
  });
  return { enabled: true, bands: bands };
}
function refreshThresholds() {
  if (!view) return;
  renderParams(view.data);
  renderEvents(view.data);
  renderChart();
}

function renderEvents(d) {
  var tb = $("#vEvents");
  tb.textContent = "";
  var distHeadEl = $("#evDistHead");
  if (distHeadEl) distHeadEl.textContent = distHead();
  var note = $("#vEventsNote");
  if (d.params.summaryStale) {
    note.textContent = d.params.summaryNotice;
    note.style.display = "";
  } else {
    note.textContent = "";
    note.style.display = "none";
  }
  var th = thresholdsFor(d.params.wavelengthNm);
  var over = 0;
  d.events.forEach(function (ev) {
    var tr = document.createElement("tr");
    var reasons = eventExceeds(ev, th);
    if (reasons) {
      tr.className = "over";
      over++;
    }
    var cells = [
      eventIcon(ev) + " " + ev.type,
      ev.number,
      fmtNum(ev.distanceM),
      ev.spliceLossDb == null ? "—" : ev.spliceLossDb.toFixed(3),
      ev.reflectionLossDb == null ? "—" : ev.reflectionLossDb.toFixed(3),
      ev.slopeDbPerKm == null ? "—" : ev.slopeDbPerKm.toFixed(3),
      ev.comment || ""
    ];
    cells.forEach(function (v, i) {
      var td = document.createElement("td");
      if (i >= 1 && i <= 5) td.className = "r";
      td.textContent = v;
      tr.appendChild(td);
    });
    var clickHint = "щелчок — выбрать событие и поставить курсор A, Shift+щелчок — курсор B";
    tr.title = reasons ? "превышение порога: " + reasons.join(", ") + " · " + clickHint : clickHint;
    tr.addEventListener("click", function (e) {
      if (e.shiftKey) view.B = ev.distanceM; else view.A = ev.distanceM;
      if (view.B <= view.A) view.B = d.rangeM;
      renderChart();
      fillEventForm(ev);
    });
    tb.appendChild(tr);
  });
  var limitNote = $("#vLimitNote");
  if (limitNote) {
    if (th) {
      limitNote.textContent = over ? "превышения: " + over : "превышений нет";
      limitNote.hidden = false;
    } else {
      limitNote.textContent = "";
      limitNote.hidden = true;
    }
  }
}

// Report options are read from the "Report settings" dialog. The logo is kept
// as a data URL in memory (only the path is stored in localStorage).
var reportLogoDataUrl = "";
function repChecked(id, fallback) {
  var el = $("#" + id);
  return el ? !!el.checked : fallback;
}
function reportOptions() {
  return {
    startEnd: repChecked("repStartEnd", true),
    thresholds: repChecked("repThresholds", true) && limitsEnabled(),
    workInfo: repChecked("repWorkInfo", true),
    comment: repChecked("repComment", true),
    fileName: repChecked("repFileName", true),
    operator: repChecked("repOperator", false),
    cursors: repChecked("repCursors", false),
    localTime: repChecked("repLocalTime", true),
    units: units(),
    headerText: $("#repHeader") ? $("#repHeader").value.trim() : "",
    extraInfo: $("#repExtra") ? $("#repExtra").value.trim() : "",
    footerText: $("#repFooter") ? $("#repFooter").value.trim() : "",
    logo: reportLogoDataUrl
  };
}
function updateLogoPreview() {
  var img = $("#repLogoPreview");
  if (!img) return;
  if (reportLogoDataUrl) {
    img.src = reportLogoDataUrl;
    img.style.display = "";
  } else {
    img.removeAttribute("src");
    img.style.display = "none";
  }
}
async function ensureReportLogo() {
  var field = $("#repLogoPath");
  var path = field ? field.value.trim() : "";
  if (!path) {
    reportLogoDataUrl = "";
    updateLogoPreview();
    return;
  }
  if (reportLogoDataUrl) {
    updateLogoPreview();
    return;
  }
  try {
    var j = await api("/api/logo", { file: path });
    reportLogoDataUrl = j.dataUrl || "";
  } catch (e) {
    reportLogoDataUrl = "";
    log(e.message, "warn");
  }
  updateLogoPreview();
}

function fillEdit(d) {
  var p = d.params;
  $("#eDate").value = fmtDate(p.date);
  $("#eCable").value = p.cable || "";
  $("#eFiber").value = p.fiber || "";
  $("#eOperator").value = p.operator || "";
  $("#eLocA").value = p.locationA || "";
  $("#eLocB").value = p.locationB || "";
  $("#eIor").value = p.ior.toFixed(4);
  $("#eComment").value = p.comment || "";
  $("#eOutDir").value = d.dir || "";
  $("#tOutDir").value = d.dir || "";
}

async function openTrace(path) {
  busy(true);
  try {
    var d = await api("/api/trace", { file: path });
    view = { path: path, data: d, A: 0, B: d.rangeM, drag: null, z0: null, z1: null };
    $("#viewerCard").hidden = false;
    $("#vName").textContent = d.name;
    $("#vMeta").textContent = "v" + d.format + " · " + fmtDist(d.rangeM) + " · точек " + d.points +
      " · событий " + d.events.length +
      (d.params.checksumState ? " · " + crcText(d.params) : "");
    renderParams(d);
    renderEvents(d);
    fillEdit(d);
    $("#evDist").value = distInput(0);
    $("#evLoss").value = "0";
    $("#evRefl").value = "0";
    $("#evSlope").value = "0";
    $("#evComment").value = "";
    $("#biDirBox").hidden = true;
    $("#lgBack").hidden = true;
    editMode = false;
    pendingEdits = [];
    $("#vVisual").textContent = "Правка графика";
    $("#vApplyVisual").disabled = true;
    $("#vEditHint").textContent = "";
    $("#chart").style.cursor = "crosshair";
    fillEventForm(null);
    renderChart();
    $("#viewerCard").scrollIntoView({ block: "start" });
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

function svgDist(evt) {
  var svg = $("#chart"), r = svg.getBoundingClientRect(), rr = viewRange();
  var vx = (evt.clientX - r.left) / r.width * CH.w;
  var m = rr.x0 + (vx - CH.l) / (CH.w - CH.l - CH.r) * (rr.x1 - rr.x0);
  return Math.max(rr.x0, Math.min(rr.x1, m));
}

function svgLevel(evt) {
  var svg = $("#chart"), r = svg.getBoundingClientRect(), rr = viewRange(), b = yBounds(rr);
  var vy = (evt.clientY - r.top) / r.height * CH.h;
  var level = b.ymax - (vy - CH.t) / (CH.h - CH.t - CH.b) * (b.ymax - b.ymin);
  return Math.max(0, Math.min(65, level));
}

$("#chart").addEventListener("mousedown", function (e) {
  if (!view) return;
  if (editMode) {
    var em = svgDist(e), el = svgLevel(e);
    pendingEdits.push({ distanceM: Number(em.toFixed(2)), levelDb: Number(el.toFixed(3)) });
    var sm = view.data.samples, best = 0, bd = Infinity;
    for (var i = 0; i < sm.x.length; i++) {
      var dd = Math.abs(sm.x[i] - em);
      if (dd < bd) { bd = dd; best = i; }
    }
    sm.y[best] = el;
    renderChart();
    $("#vEditHint").textContent = "изменено точек: " + pendingEdits.length;
    $("#vApplyVisual").disabled = false;
    e.preventDefault();
    return;
  }
  var m = svgDist(e), rr = viewRange();
  var tol = (rr.x1 - rr.x0) * 12 / (CH.w - CH.l - CH.r);
  if (Math.abs(m - view.A) <= tol) view.drag = "A";
  else if (Math.abs(m - view.B) <= tol) view.drag = "B";
  else {
    view.drag = Math.abs(m - view.A) <= Math.abs(m - view.B) ? "A" : "B";
    view[view.drag] = m;
    renderChart();
  }
  e.preventDefault();
});
window.addEventListener("mousemove", function (e) {
  if (!view || !view.drag) return;
  view[view.drag] = svgDist(e);
  renderChart();
});
window.addEventListener("mouseup", function () { if (view) view.drag = null; });
$("#chart").addEventListener("wheel", function (e) {
  if (!view) return;
  e.preventDefault();
  var rr = viewRange();
  var maxM = view.data.rangeM || rr.x1;
  var span = rr.x1 - rr.x0;
  if (e.shiftKey) {
    var shift = span * (e.deltaY > 0 ? 0.12 : -0.12);
    var a0 = Math.max(0, rr.x0 + shift), b0 = Math.min(maxM, rr.x1 + shift);
    if (b0 - a0 >= span - 1e-6) { view.z0 = a0; view.z1 = b0; }
  } else {
    var factor = e.deltaY > 0 ? 1.25 : 0.8;
    var c = svgDist(e);
    var n0 = Math.max(0, c - (c - rr.x0) * factor);
    var n1 = Math.min(maxM, c + (rr.x1 - c) * factor);
    if (n1 - n0 >= 0.5) { view.z0 = n0; view.z1 = n1; }
  }
  renderChart();
}, { passive: false });
$("#chart").addEventListener("dblclick", function () {
  if (!view) return;
  view.z0 = null; view.z1 = null; renderChart();
});

$("#vClose").addEventListener("click", function () {
  $("#viewerCard").hidden = true;
  $("#navWrap").hidden = true;
  view = null;
});
$("#vReveal").addEventListener("click", async function () {
  if (!view) return;
  try { await api("/api/reveal", { file: view.path }); } catch (e) { log(e.message, "err"); }
});
$("#vPrint").addEventListener("click", function () { printReport(); });
$("#vPng").addEventListener("click", function () { saveChartPng(); });
$("#vSave").addEventListener("click", async function () {
  if (!view) return;
  var body = {
    file: view.path,
    outDir: $("#eOutDir").value.trim(),
    fields: {
      date: $("#eDate").value.trim(),
      cable: $("#eCable").value.trim(),
      fiber: $("#eFiber").value.trim(),
      operator: $("#eOperator").value.trim(),
      locationA: $("#eLocA").value.trim(),
      locationB: $("#eLocB").value.trim(),
      comment: $("#eComment").value.trim(),
      ior: $("#eIor").value.trim()
    }
  };
  busy(true);
  try {
    var j = await api("/api/edit", body);
    log("Сохранена копия: " + j.out, "ok");
    logCrcRecalculated(j);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

$("#vCrop").addEventListener("click", async function () {
  if (!view) return;
  if (view.B - view.A < 1) {
    log("Разнесите курсоры A и B: обрезка идёт по их положению", "err");
    return;
  }
  busy(true);
  try {
    var j = await api("/api/crop", { file: view.path, aM: view.A, bM: view.B, outDir: $("#tOutDir").value.trim() });
    log("Обрезано: " + j.out + " · " + fmtDist(j.rangeM) + " · событий " + j.events, "ok");
    logCrcRecalculated(j);
    await openTrace(j.out);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

$("#vSmooth").addEventListener("click", async function () {
  if (!view) return;
  if (view.B - view.A < view.data.resolutionM * 10) {
    log("Для шумоподавления нужен участок между A и B не короче 10 точек", "err");
    return;
  }
  busy(true);
  try {
    var j = await api("/api/denoise", {
      file: view.path, aM: view.A, bM: view.B,
      width: $("#dWidth").value.trim() || 9,
      outDir: $("#tOutDir").value.trim()
    });
    log("Шумоподавление: " + j.out + " · окно " + j.width + " точек", "ok");
    logCrcRecalculated(j);
    await openTrace(j.out);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

$("#evAdd").addEventListener("click", function () { applyEvent("add"); });
$("#evUpdate").addEventListener("click", function () { applyEvent("update"); });
$("#evDelete").addEventListener("click", function () { applyEvent("delete"); });
$("#evDetect").addEventListener("click", async function () {
  if (!view) return;
  if (!$("#setExperimental").checked) {
    log("Автопоиск событий — экспериментальная функция: включите её в настройках", "warn");
    return;
  }
  if (!confirm("Автопоиск — экспериментальная функция: возможны ложные события и неверный конец волокна. Заменить таблицу событий результатом автопоиска?")) return;
  busy(true);
  try {
    var j = await api("/api/event", {
      file: view.path,
      action: "detect",
      outDir: $("#tOutDir").value.trim()
    });
    log(
      "Автопоиск: " + j.out + " · событий " + j.events +
        (j.totalsPreserved ? " · сводка прибора не пересчитана" : ""),
      "ok"
    );
    logCrcRecalculated(j);
    selEvent = null;
    await openTrace(j.out);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

function renderBiDir(j) {
  lastBidir = j;
  var tb = $("#biRows");
  tb.textContent = "";
  var matched = 0;
  j.pairs.forEach(function (p) {
    var tr = document.createElement("tr");
    if (p.backwardLossDb != null) matched++;
    var refl = p.forwardReflectionDb.toFixed(1) + " / " +
      (p.backwardReflectionDb == null ? "—" : p.backwardReflectionDb.toFixed(1));
    [p.number, fmtNum(p.distanceM), p.forwardLossDb.toFixed(3),
      p.backwardLossDb == null ? "—" : p.backwardLossDb.toFixed(3),
      p.averageLossDb == null ? "—" : p.averageLossDb.toFixed(3),
      refl, p.comment || ""].forEach(function (v, i) {
      var td = document.createElement("td");
      if (i >= 2 && i <= 5) td.className = "r";
      td.textContent = v;
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  });
  $("#biDirMeta").textContent = " · прямая " + j.front.name + " ↔ " + j.back.name +
    " · сопоставлено " + matched + " из " + j.pairs.length +
    " (допуск " + j.toleranceM.toFixed(0) + " м)";
  $("#biDirBox").hidden = false;
  $("#lgBack").hidden = false;
}

function applyBiDir(j) {
  view.back = j.back;
  renderChart();
  renderBiDir(j);
  var why = j.candidate && j.candidate.reasons && j.candidate.reasons.length
    ? " · " + j.candidate.reasons.join(", ")
    : "";
  log((j.pickedBy === "auto" ? "Обратная подобрана: " : "Двунаправленный режим: ") +
    j.front.name + " ↔ " + j.back.name + why, "ok");
  (j.warnings || []).slice(0, 20).forEach(function (w) { log(w.warning + ": " + w.file, "warn"); });
}

$("#vBiDir").addEventListener("click", async function () {
  if (!view) return;
  try {
    var picked = await api("/api/browse", { kind: "open", title: "Выберите обратную трассу", default: view.path });
    if (!picked.path) return;
    busy(true);
    applyBiDir(await api("/api/bidir", { file: view.path, backFile: picked.path }));
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

$("#vBiDirAuto").addEventListener("click", async function () {
  if (!view) return;
  busy(true);
  try {
    applyBiDir(await api("/api/bidir", { file: view.path }));
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

$("#vVisual").addEventListener("click", function () {
  if (!view) return;
  editMode = !editMode;
  $("#vVisual").textContent = editMode ? "Правка графика: включена" : "Правка графика";
  $("#chart").style.cursor = editMode ? "cell" : "crosshair";
  $("#vEditHint").textContent = editMode
    ? "щелчок по графику задаёт уровень в этой точке"
    : (pendingEdits.length ? "изменено точек: " + pendingEdits.length : "");
});

$("#vApplyVisual").addEventListener("click", async function () {
  if (!view || !pendingEdits.length) return;
  busy(true);
  try {
    var j = await api("/api/setpoint", { file: view.path, points: pendingEdits, outDir: $("#tOutDir").value.trim() });
    log("Правка графика сохранена: " + j.out + " · точек " + j.changed, "ok");
    logCrcRecalculated(j);
    pendingEdits = [];
    await openTrace(j.out);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
});

function buildPrintSection(d, withCursors, report) {
  var p = d.params;
  report = report || reportOptions();
  var saveView = view;
  view = { path: d.path, data: d, A: 0, B: d.rangeM, drag: null, z0: null, z1: null };
  var wrap = document.createElement("div");
  wrap.style.pageBreakAfter = "always";

  function textBlock(cls, text) {
    var el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    return el;
  }

  if (report.headerText) wrap.appendChild(textBlock("printtext", report.headerText));

  var head = document.createElement("div");
  head.className = "printhead";
  var h1 = document.createElement("h1");
  h1.textContent = "Протокол рефлектограммы: " + d.name;
  head.appendChild(h1);
  if (report.logo) {
    var logo = document.createElement("img");
    logo.src = report.logo;
    logo.alt = "Логотип";
    head.appendChild(logo);
  }
  wrap.appendChild(head);
  var note = document.createElement("div");
  note.className = "note";
  note.textContent = "OpenSTV __VERSION__ · сформировано " + new Date().toLocaleString("ru-RU");
  wrap.appendChild(note);

  var params = [];
  if (report.fileName) params.push(["Файл", d.path]);
  if (report.workInfo) {
    params.push(
      [report.localTime ? "Дата измерения" : "Дата измерения (UTC)", fmtDate(p.date, report.localTime)],
      ["Длина волны", p.wavelengthNm + " нм"],
      ["Импульс", p.pulseNs.join(" / ") + " нс"],
      ["Длина окна данных", fmtDist(d.rangeM)],
      ["Длина по данным прибора (n)", d.fiberLengthM == null ? "не найдена" : fmtDist(d.fiberLengthM)],
      ["Точек", String(d.points)],
      ["Разрешение", (d.resolutionM * 1000).toFixed(0) + " мм"],
      ["Показатель преломления", p.ior.toFixed(4)],
      ["Кабель", p.cable || "—"],
      ["Волокно", p.fiber || "—"],
      ["Прибор", [p.supplier, p.otdr].filter(Boolean).join(" ") || "—"],
      ["Серийный номер", p.otdrSerial || "—"],
      ["ПО", p.software || "—"]
    );
  }
  if (report.startEnd) {
    params.push(["Начало (A)", p.locationA || "—"], ["Конец (B)", p.locationB || "—"]);
  }
  if (report.operator) params.push(["Оператор", p.operator || "—"]);
  if (report.comment) params.push(["Комментарий", p.comment || "—"]);
  var printLimits = report.thresholds ? thresholdsFor(p.wavelengthNm) : null;
  if (printLimits) {
    params.push(["Порог сварки", printLimits.splice == null ? "—" : printLimits.splice.toFixed(3) + " дБ"]);
    params.push(["Порог отражения", printLimits.reflection == null ? "—" : printLimits.reflection.toFixed(1) + " дБ"]);
  }
  if (report.cursors) {
    params.push(["Курсор A", fmtDist(0)], ["Курсор B", fmtDist(d.rangeM)]);
  }
  var t = document.createElement("table");
  for (var i = 0; i < params.length; i += 2) {
    var tr = document.createElement("tr");
    [params[i], params[i + 1] || ["", ""]].forEach(function (kv) {
      var th = document.createElement("th");
      th.textContent = kv[0];
      var td = document.createElement("td");
      td.textContent = kv[1];
      tr.appendChild(th);
      tr.appendChild(td);
    });
    t.appendChild(tr);
  }
  wrap.appendChild(t);
  if (report.extraInfo) wrap.appendChild(textBlock("printtext", report.extraInfo));

  var h2c = document.createElement("h2");
  h2c.textContent = "Рефлектограмма";
  wrap.appendChild(h2c);
  var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  var savedW = CH.w, savedH = CH.h;
  CH.w = 1000;
  CH.h = 300;
  svg.setAttribute("viewBox", "0 0 1000 300");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.innerHTML = chartSvg({ x0: 0, x1: d.rangeM || 1, hideCursors: !withCursors });
  CH.w = savedW;
  CH.h = savedH;
  wrap.appendChild(svg);

  var h2e = document.createElement("h2");
  h2e.textContent = "События";
  wrap.appendChild(h2e);
  var et = document.createElement("table");
  var eventHead = document.createElement("tr");
  ["№", units() === "m" ? "Расстояние, м" : "Расстояние, км", "Тип", "Потери, дБ", "Отражение, дБ", "Затухание, дБ/км", "Комментарий"].forEach(function (label) {
    var th = document.createElement("th");
    th.textContent = label;
    eventHead.appendChild(th);
  });
  et.appendChild(eventHead);
  d.events.forEach(function (ev) {
    var tr = document.createElement("tr");
    var reasons = eventExceeds(ev, printLimits);
    if (reasons) {
      tr.className = "over";
      tr.title = "превышение порога: " + reasons.join(", ");
    }
    [ev.number, fmtNum(ev.distanceM), ev.type, dbText(ev.spliceLossDb, 3), dbText(ev.reflectionLossDb, 1), dbText(ev.slopeDbPerKm, 3), ev.comment || ""].forEach(function (v) {
      var td = document.createElement("td");
      td.textContent = v;
      tr.appendChild(td);
    });
    et.appendChild(tr);
  });
  wrap.appendChild(et);
  if (report.footerText) wrap.appendChild(textBlock("printsign", report.footerText));
  view = saveView;
  return wrap;
}

async function printReport() {
  if (!view) return;
  await ensureReportLogo();
  var report = reportOptions();
  var area = $("#printArea");
  area.textContent = "";
  area.appendChild(buildPrintSection(view.data, report.cursors, report));
  window.print();
}

async function printAll() {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  busy(true);
  try {
    await ensureReportLogo();
    var report = reportOptions();
    var area = $("#printArea");
    area.textContent = "";
    for (var i = 0; i < files.length; i++) {
      var d = await api("/api/trace", { file: files[i] });
      area.appendChild(buildPrintSection(d, false, report));
    }
    log("Печать: " + files.length + " трасс", "ok");
    window.print();
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

var pickedFiles = null;
var SCAN_PAGE = 250;
var MAX_SCAN = 1000;

function applyScan(j) {
  rows = j.rows;
  selected = new Set(rows.map(function (r) { return r.path; }));
  render();
  $("#resultCard").hidden = rows.length === 0;
  var label = j.source === "files" ? "Файлов" : "Трасс";
  $("#stats").innerHTML = label + ": <b>" + j.total + "</b> · событий: <b>" + j.events + "</b>" +
    (j.errors.length ? " · пропущено: <b>" + j.errors.length + "</b>" : "");
  if (j.suggest) {
    $("#xlsxOut").value = j.suggest.xlsx;
    $("#csvOut").value = j.suggest.csv;
    $("#outDir").value = j.suggest.outDir;
    $("#spanOut").value = j.suggest.xlsx.replace(/\.xlsx$/i, "_span.xlsx");
    $("#protoOut").value = j.suggest.xlsx.replace(/report\.xlsx$/i, "protocol.html");
    $("#gOutDir").value = j.suggest.outDir.replace(/_испр$/, "");
  }
  j.errors.slice(0, 10).forEach(function (e) { log("пропуск: " + e.file + " — " + e.error, "warn"); });
  log("Найдено: " + j.total, "ok");
}

async function scan() {
  var dir = $("#dir").value.trim();
  var useFiles = pickedFiles && pickedFiles.length;
  if (!useFiles && !dir) { log("Выберите папку или файлы", "err"); return; }
  busy(true);
  log(useFiles ? "Читаю выбранные файлы: " + pickedFiles.length + " …" : "Сканирую " + dir + " …");
  var rootConfirmed = false;
  try {
    var request = useFiles
      ? function (offset, limit) { return api("/api/scan", { files: pickedFiles, offset: offset, limit: limit, confirmRoot: rootConfirmed }); }
      : function (offset, limit) { return api("/api/scan", { dir: dir, recursive: $("#rec").checked, offset: offset, limit: limit, confirmRoot: rootConfirmed }); };
    var acc = null;
    var offset = 0;
    var truncated = false;
    for (;;) {
      var j;
      try {
        j = await request(offset, SCAN_PAGE);
      } catch (e) {
        // The server refuses to scan a whole disk (or a file in a drive root)
        // without an explicit confirmation. Ask the operator and retry once
        // with confirmRoot: true; no other error is swallowed here.
        if (e && e.code === "confirmRoot" && !rootConfirmed) {
          if (!confirm("Сканирование всего диска (или файла в его корне) может занять много времени и открыть доступ ко всем файлам диска. Продолжить?")) {
            log("Сканирование отменено", "warn");
            return;
          }
          rootConfirmed = true;
          offset = 0;
          acc = null;
          truncated = false;
          continue;
        }
        throw e;
      }
      if (!acc) {
        acc = { rows: [], errors: [], warnings: [], events: 0, source: j.source, suggest: j.suggest, foundTotal: j.foundTotal };
      }
      acc.rows = acc.rows.concat(j.rows);
      acc.errors = acc.errors.concat(j.errors);
      acc.warnings = acc.warnings.concat(j.warnings || []);
      acc.events += j.events;
      if (j.nextOffset == null) break;
      if (acc.rows.length >= MAX_SCAN) { truncated = true; break; }
      offset = j.nextOffset;
    }
    acc.total = acc.rows.length;
    applyScan(acc);
    (acc.warnings || []).slice(0, 20).forEach(function (w) { log(w.warning + ": " + w.file, "warn"); });
    if ((acc.warnings || []).length > 20) log("…ещё " + (acc.warnings.length - 20) + " предупреждений", "warn");
    if (truncated) {
      log("Показаны первые " + acc.rows.length + " из " + acc.foundTotal + " — уточните папку", "warn");
    }
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function scanFiles(paths) {
  pickedFiles = paths.slice();
  if (paths.length === 1) $("#dir").value = paths[0];
  await scan();
}

// Drag and drop: Electron gives real paths through the preload bridge. In a
// plain browser the File object has no path, so the drop is reported, not
// guessed.
function draggedPaths(dt) {
  var bridge = window.openstvDesktop;
  if (!bridge || typeof bridge.pathForFile !== "function" || !dt || !dt.files) return [];
  var out = [];
  for (var i = 0; i < dt.files.length; i++) {
    var path = bridge.pathForFile(dt.files[i]);
    if (path) out.push(path);
  }
  return out;
}

function dragHasFiles(e) {
  var dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length) return true;
  if (!dt.types) return false;
  return Array.prototype.indexOf.call(dt.types, "Files") >= 0;
}

window.addEventListener("dragenter", function (e) {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  $("#dropHint").hidden = false;
});
window.addEventListener("dragover", function (e) {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", function (e) {
  if (!dragHasFiles(e) || e.relatedTarget) return;
  $("#dropHint").hidden = true;
});
window.addEventListener("drop", async function (e) {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  $("#dropHint").hidden = true;
  var paths = draggedPaths(e.dataTransfer);
  if (!paths.length) {
    log("Перетаскивание файлов работает в оконной версии OpenSTV: браузер не отдаёт путь к файлу", "warn");
    return;
  }
  await scanFiles(paths);
});

async function doExport(type) {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  var out = type === "xlsx" ? $("#xlsxOut").value.trim() : $("#csvOut").value.trim();
  var folder = files[0].replace(/[\\/][^\\/]+$/, "");
  var suggested = out || folder + (type === "xlsx" ? "\\report.xlsx" : "\\events.csv");
  try {
    var picked = await api("/api/browse", { kind: "save", title: "Куда сохранить отчёт", default: suggested });
    if (!picked.path) { log("Экспорт отменён", "warn"); return; }
    out = picked.path;
    if (type === "xlsx") $("#xlsxOut").value = out; else $("#csvOut").value = out;
  } catch (e) {
    log(e.message, "err");
    return;
  }
  busy(true);
  await ensureReportLogo();
  var charts = type === "xlsx" ? repChecked("xlsxCharts", true) : true;
  if (type === "xlsx" && charts && files.length > CHART_HINT_TRACES) {
    log("Выбрано " + files.length + " трасс: отключите графики в отчёте, чтобы уменьшить объём памяти", "warn");
  }
  log("Экспорт: " + files.length + " трасс …");
  try {
    var j = await api("/api/export", { type: type, files: files, out: out, charts: charts, thresholds: thresholdPayload(), report: reportOptions() });
    log("Готово: " + j.out + " · трасс " + j.traces + " · событий " + j.events, "ok");
    if (j.skipped && j.skipped.length) log("пропущено файлов: " + j.skipped.length, "warn");
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function doTransform() {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  var outDir = $("#outDir").value.trim();
  if (!outDir) { log("Укажите папку результата", "err"); return; }
  function v(id) { return $("#" + id).value.trim(); }
  var body = {
    files: files, outDir: outDir, dryRun: $("#dry").checked,
    date: v("date"), shiftDays: v("shiftDays"), fiberStart: v("fiberStart"),
    cable: v("cable"), operator: v("operator"), locationA: v("locationA"),
    locationB: v("locationB"), comment: v("comment"), ior: v("ior"), template: v("template"),
    pulseNs: v("mPulse"), averagingTimeS: v("mAveraging"),
    recalcCrc: $("#setRecalcCrc").checked
  };
  busy(true);
  log((body.dryRun ? "Планирую" : "Обрабатываю") + ": " + files.length + " трасс …");
  try {
    var j = await api("/api/transform", body);
    log((j.dryRun ? "План" : "Записано") + ": " + j.written + " из " + files.length + " → " + j.target, "ok");
    (j.warnings || []).slice(0, 20).forEach(function (w) { log(w.warning + ": " + w.file, "warn"); });
    if ((j.warnings || []).length > 20) log("…ещё " + (j.warnings.length - 20) + " предупреждений", "warn");
    j.errors.slice(0, 20).forEach(function (e) { log("пропуск: " + e.file + " — " + e.error, "warn"); });
    if (j.errors.length > 20) log("…ещё " + (j.errors.length - 20) + " ошибок", "warn");
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

function spanCondition(numberId, distanceId) {
  var v = parseFloat(String($(distanceId).value).replace(",", "."));
  if (isFinite(v) && v >= 0) return { distanceM: units() === "m" ? v : v * 1000, toleranceM: 10 };
  return Number($(numberId).value) || 1;
}

async function doSpan() {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  busy(true);
  await ensureReportLogo();
  try {
    var j = await api("/api/span", {
      files: files,
      out: $("#spanOut").value.trim(),
      eventA: spanCondition("#spanA", "#spanADist"),
      eventB: spanCondition("#spanB", "#spanBDist"),
      report: reportOptions()
    });
    log("Отчёт по участку: " + j.out + " · трасс " + j.traces, "ok");
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function doProtocol() {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  busy(true);
  try {
    var j = await api("/api/protocol", {
      files: files,
      kind: $("#protoKind").value,
      org: $("#protoOrg").value.trim(),
      object: $("#protoObject").value.trim(),
      cable: $("#protoCable").value.trim(),
      normPerKm: $("#protoNorm").value.trim(),
      endEventLoss: $("#protoEndLoss").value,
      out: $("#protoOut").value.trim()
    });
    log("Протокол: " + j.out + " · трасс " + j.traces + ". Откройте его в Word или распечатайте.", "ok");
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function doCreate() {
  var outDir = $("#gOutDir").value.trim() || $("#outDir").value.trim();
  if (!outDir) { log("Укажите папку результата", "err"); return; }
  var events = [];
  $("#gEvents").value.split(/\\r?\\n/).forEach(function (line, i) {
    if (!line.trim()) return;
    var p = line.split(";").map(function (s) { return s.trim(); });
    var km = parseFloat((p[0] || "0").replace(",", "."));
    if (!isFinite(km)) { log("Строка событий " + (i + 1) + ": не понимаю расстояние", "err"); return; }
    events.push({
      distanceM: km * 1000,
      spliceLossDb: parseFloat((p[1] || "0").replace(",", ".")) || 0,
      reflectionLossDb: parseFloat((p[2] || "0").replace(",", ".")) || 0,
      comment: p[3] || ""
    });
  });
  busy(true);
  try {
    var j = await api("/api/create", {
      outDir: outDir,
      name: $("#gName").value.trim(),
      rangeM: (parseFloat(String($("#gRange").value).replace(",", ".")) || 0) * 1000,
      points: parseInt($("#gPoints").value, 10) || 4000,
      wavelengthNm: parseInt($("#gWave").value, 10) || 1310,
      pulseNs: parseInt($("#gPulse").value, 10) || 10,
      ior: parseFloat(String($("#gIor").value).replace(",", ".")) || 1.468,
      slopeDbPerKm: parseFloat(String($("#gSlope").value).replace(",", ".")) || 0.35,
      cableId: $("#gCable").value.trim(),
      fiberId: $("#gFiber").value.trim(),
      operator: $("#gOperator").value.trim(),
      comment: $("#gComment").value.trim(),
      events: events
    });
    log("Создана трасса: " + j.out + " · точек " + j.points + " · событий " + j.events, "ok");
    await openTrace(j.out);
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function doMeasure() {
  var files = selectedFiles();
  if (!files.length) { log("Ничего не выбрано", "err"); return; }
  var outDir = $("#outDir").value.trim();
  if (!outDir) { log("Укажите папку результата", "err"); return; }
  busy(true);
  try {
    var j = await api("/api/measure", {
      files: files,
      outDir: outDir,
      ior: $("#ior").value.trim(),
      pulseNs: $("#mPulse").value.trim(),
      averagingTimeS: $("#mAveraging").value.trim()
    });
    log("Параметры измерения записаны: " + j.written + " из " + files.length + " → " + j.target, "ok");
    (j.warnings || []).slice(0, 20).forEach(function (w) { log(w.warning + ": " + w.file, "warn"); });
    j.errors.slice(0, 20).forEach(function (e) { log("пропуск: " + e.file + " — " + e.error, "warn"); });
  } catch (e) {
    log(e.message, "err");
  } finally {
    busy(false);
  }
}

async function pick(kind, targetId, title, def) {
  try {
    var j = await api("/api/browse", { kind: kind, title: title, default: def || "" });
    if (j.path) {
      $("#" + targetId).value = j.path;
      if (targetId === "repLogoPath") {
        reportLogoDataUrl = "";
        await ensureReportLogo();
      }
      saveSettings();
    }
  } catch (e) {
    log(e.message, "err");
  }
}

$("#browseDir").addEventListener("click", async function () {
  pickedFiles = null;
  await pick("dir", "dir", "Папка с трассами", $("#dir").value);
});
$("#browseFiles").addEventListener("click", async function () {
  try {
    var j = await api("/api/browse", { kind: "files", title: "Выберите файлы трасс", default: $("#dir").value });
    if (j.paths && j.paths.length) await scanFiles(j.paths);
  } catch (e) {
    log(e.message, "err");
  }
});
$("#dir").addEventListener("input", function () { pickedFiles = null; });

async function quitApp() {
  try { await fetch("/api/quit", { method: "POST", headers: { "x-openstv-token": TOKEN } }); } catch (e) {}
  document.body.innerHTML = '<div style="padding:48px;font:16px system-ui,sans-serif;color:#1b2430">OpenSTV остановлен. Это окно можно закрыть.</div>';
}

// ---- menus and dialogs ----
function closeMenus() {
  document.querySelectorAll(".menu.open").forEach(function (m) { m.classList.remove("open"); });
}
document.querySelectorAll(".menu > button").forEach(function (b) {
  b.addEventListener("click", function (e) {
    var menu = b.parentNode;
    var was = menu.classList.contains("open");
    closeMenus();
    if (!was) menu.classList.add("open");
    e.stopPropagation();
  });
});
document.addEventListener("click", function (e) {
  if (!e.target.closest(".menu")) closeMenus();
});

function openDlg(id) {
  var d = $("#" + id);
  if (!d) return;
  d.hidden = false;
}
function closeDlg(id) {
  var d = $("#" + id);
  if (d) d.hidden = true;
}
document.querySelectorAll("[data-close]").forEach(function (b) {
  b.addEventListener("click", function () { closeDlg(b.getAttribute("data-close")); });
});
document.querySelectorAll(".overlay").forEach(function (o) {
  o.addEventListener("click", function (e) { if (e.target === o) o.hidden = true; });
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") {
    closeMenus();
    document.querySelectorAll(".overlay:not([hidden])").forEach(function (o) { o.hidden = true; });
  }
});

function toggleFiles() {
  var work = $("#work");
  work.classList.toggle("nofiles");
  $("#setFiles").checked = !work.classList.contains("nofiles");
  saveSettings();
  relayout();
}

function zoomBy(factor) {
  if (!view) return;
  var rr = viewRange(), maxM = view.data.rangeM || rr.x1;
  var c = (rr.x0 + rr.x1) / 2;
  var n0 = Math.max(0, c - (c - rr.x0) * factor);
  var n1 = Math.min(maxM, c + (rr.x1 - c) * factor);
  if (n1 - n0 >= 0.5) { view.z0 = n0; view.z1 = n1; renderChart(); }
}
function zoomReset() {
  if (!view) return;
  view.z0 = null; view.z1 = null; renderChart();
}

var lastBidir = null;

// Unit switch: redraw everything that shows a distance. The stored trace data
// and the API stay in metres/kilometres.
function refreshUnits() {
  var label = units() === "m" ? "или м" : "или км";
  ["spanDistAUnit", "spanDistBUnit"].forEach(function (id) {
    var el = $("#" + id);
    if (el) el.textContent = label;
  });
  var distLabel = $("#evDistLabel");
  if (distLabel) distLabel.textContent = units() === "m" ? "Расстояние, м" : "Расстояние, км";
  var biHead = $("#biDistHead");
  if (biHead) biHead.textContent = units() === "m" ? "Дистанция, м" : "Дистанция, км";
  if (view) {
    renderParams(view.data);
    renderEvents(view.data);
    if (lastBidir && !$("#biDirBox").hidden) renderBiDir(lastBidir);
    renderChart();
  }
}

async function saveChartPng() {
  if (!view) return;
  var svg = $("#chart");
  var clone = svg.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(CH.w));
  clone.setAttribute("height", String(CH.h));
  var xml = new XMLSerializer().serializeToString(clone);
  // A data URL loads everywhere, while blob URLs are blocked by the page CSP
  // in Electron and in some Chromium builds.
  var url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  try {
    var img = await new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error("SVG")); };
      im.src = url;
    });
    var scale = 2;
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(CH.w * scale);
    canvas.height = Math.round(CH.h * scale);
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    var dataUrl = canvas.toDataURL("image/png");
    var folder = view.path.replace(/[\\/][^\\/]+$/, "");
    var base = String(view.data.name || "trace").replace(/\\.[^.]+$/, "");
    var picked = await api("/api/browse", {
      kind: "save",
      title: "Куда сохранить скриншот",
      default: folder + "\\\\" + base + ".png"
    });
    if (!picked.path) { log("Сохранение отменено", "warn"); return; }
    var j = await api("/api/screenshot", { out: picked.path, dataUrl: dataUrl });
    log("Скриншот графика: " + j.out, "ok");
  } catch (e) {
    log("Не удалось сохранить PNG: " + e.message, "err");
  }
}

// Toolbar and menu commands.
var COMMANDS = {
  browse: function () { $("#browseDir").click(); },
  browseFiles: function () { $("#browseFiles").click(); },
  scan: function () { scan(); },
  create: function () { openDlg("dlgCreate"); },
  save: function () { if (view) openDlg("dlgProps"); },
  closeTrace: function () { if (view) $("#vClose").click(); },
  quit: quitApp,
  files: toggleFiles,
  log: function () { openDlg("dlgLog"); },
  settings: function () { openDlg("dlgSettings"); },
  zoom1: zoomReset,
  ratio: function () { $("#setRatio").checked = !$("#setRatio").checked; applyRatio(); },
  addEvent: function () { if (view) { openDlg("dlgProps"); $("#evAdd").click(); } },
  saveEvent: function () { if (view) { openDlg("dlgProps"); $("#evUpdate").click(); } },
  delEvent: function () { if (view) { openDlg("dlgProps"); $("#evDelete").click(); } },
  autodetect: function () {
    if (!view) return;
    if (!$("#setExperimental").checked || $("#evDetect").hidden) {
      log("Автопоиск событий — экспериментальная функция: включите её в настройках", "warn");
      return;
    }
    $("#evDetect").click();
  },
  props: function () { if (view) openDlg("dlgProps"); },
  xlsx: function () { doExport("xlsx"); },
  csv: function () { doExport("csv"); },
  print: function () { if (view) printReport(); },
  printAll: printAll,
  span: function () { openDlg("dlgReports"); },
  protocol: function () { openDlg("dlgReports"); },
  batch: function () { openDlg("dlgBatch"); },
  measure: function () { openDlg("dlgBatch"); },
  registries: function () { renderRegistries(); openDlg("dlgRegistries"); },
  bidir: function () { if (view) $("#vBiDir").click(); },
  crop: function () { if (view) $("#vCrop").click(); },
  smooth: function () { if (view) $("#vSmooth").click(); },
  png: saveChartPng,
  visual: function () { if (view) $("#vVisual").click(); },
  about: function () {
    alert("OpenSTV __VERSION__\\nПросмотр, редактирование и пакетная обработка OTDR-трасс (SOR/Bellcore).\\n\\nФайлы SOR читаются напрямую.");
  },
  gaps: function () {
    alert("Просмотр рефлектограмм, курсоры A/B, зум, события.\\nПравка паспорта и событий, обрезка, шумоподавление, правка графика.\\nExcel/CSV, печать и PDF, протоколы ВОЛС, отчёт по участку A→B.\\nСоздание новых трасс, двунаправленный режим, пакетные преобразования.\\nРеестры OTDR и кабелей.");
  }
};
document.querySelectorAll("[data-cmd]").forEach(function (b) {
  b.addEventListener("click", function () {
    closeMenus();
    var fn = COMMANDS[b.getAttribute("data-cmd")];
    if (fn) fn();
  });
});

$("#tbOpen").addEventListener("click", function () { $("#browseFiles").click(); });
$("#tbSave").addEventListener("click", function () { if (view) { openDlg("dlgProps"); } });
$("#tbPrint").addEventListener("click", function () { if (view) printReport(); });$("#tbTable").addEventListener("click", toggleFiles);
$("#tbZoomIn").addEventListener("click", function () { zoomBy(0.7); });
$("#tbZoomOut").addEventListener("click", function () { zoomBy(1.4); });
$("#tbZoom1").addEventListener("click", zoomReset);
$("#tbSettings").addEventListener("click", function () { openDlg("dlgSettings"); });
$("#tbProps").addEventListener("click", function () { if (view) openDlg("dlgProps"); });
$("#tbReports").addEventListener("click", function () { openDlg("dlgReports"); });

function applyExperimental() {
  var on = !$("#setExperimental") || $("#setExperimental").checked;
  var btn = $("#evDetect");
  if (btn) btn.hidden = !on;
  var hint = $("#setExperimentalHint");
  if (hint) hint.hidden = !on;
}
$("#setExperimental").addEventListener("change", function () {
  applyExperimental();
  saveSettings();
});
function applyRatio() {
  var wide = $("#setRatio").checked;
  panelSizes.events = wide ? 120 : 184;
  applyPanelSizes();
  if (view) scheduleChart();
}
$("#setRatio").addEventListener("change", applyRatio);
$("#setGrid").addEventListener("change", function () {
  if (view) renderChart();
  saveSettings();
});
$("#setEventMarks").addEventListener("change", function () {
  if (view) renderChart();
  saveSettings();
});
$("#setNavigator").addEventListener("change", function () {
  if (view) renderChart();
  saveSettings();
});
$("#setUnits").addEventListener("change", function () {
  refreshUnits();
  saveSettings();
});
$("#setEventLimits").addEventListener("change", function () {
  refreshThresholds();
  saveSettings();
});
["thSplice1310", "thRefl1310", "thSplice1550", "thRefl1550", "thSpliceOther", "thReflOther"].forEach(function (id) {
  var el = $("#" + id);
  if (!el) return;
  el.addEventListener("input", function () {
    refreshThresholds();
    saveSettings();
  });
  el.addEventListener("change", function () {
    refreshThresholds();
    saveSettings();
  });
});
$("#thDefaults").addEventListener("click", function () {
  $("#thSplice1310").value = "0.20";
  $("#thRefl1310").value = "-50";
  $("#thSplice1550").value = "0.20";
  $("#thRefl1550").value = "-50";
  $("#thSpliceOther").value = "0.20";
  $("#thReflOther").value = "-50";
  refreshThresholds();
  saveSettings();
});
$("#openReportOptions").addEventListener("click", async function () {
  openDlg("dlgReportOptions");
  await ensureReportLogo();
});
$("#repLogoClear").addEventListener("click", function () {
  $("#repLogoPath").value = "";
  reportLogoDataUrl = "";
  updateLogoPreview();
  saveSettings();
});
$("#repDefaults").addEventListener("click", function () {
  $("#repFileName").checked = true;
  $("#repWorkInfo").checked = true;
  $("#repStartEnd").checked = true;
  $("#repOperator").checked = false;
  $("#repComment").checked = true;
  $("#repThresholds").checked = true;
  $("#repCursors").checked = false;
  $("#repLocalTime").checked = true;
  $("#repHeader").value = "";
  $("#repExtra").value = "";
  $("#repFooter").value = "";
  $("#repLogoPath").value = "";
  reportLogoDataUrl = "";
  updateLogoPreview();
  saveSettings();
  if (view) renderParams(view.data);
});
["repFileName", "repWorkInfo", "repStartEnd", "repOperator", "repComment", "repThresholds",
  "repCursors", "repLocalTime"].forEach(function (id) {
  var el = $("#" + id);
  if (!el) return;
  el.addEventListener("change", function () {
    if (view) renderParams(view.data);
    saveSettings();
  });
});
$("#setFiles").addEventListener("change", function () {
  $("#work").classList.toggle("nofiles", !$("#setFiles").checked);
  saveSettings();
});
$("#setLsa").addEventListener("change", function () {
  $("#lsa").checked = $("#setLsa").checked;
  if (view) updateReadout();
  saveSettings();
});
$("#lsa").addEventListener("change", function () {
  $("#setLsa").checked = $("#lsa").checked;
  if (view) updateReadout();
  saveSettings();
});
$("#setReset").addEventListener("click", function () {
  try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
  log("Сохранённые поля сброшены", "ok");
});

// The language lives on the server: reports are generated there, so a local
// preference alone would leave Excel and protocol files in the old language.
$("#setLang").value = document.documentElement.lang === "en" ? "en" : "ru";
$("#setLang").addEventListener("change", async function () {
  try {
    await api("/api/lang", { lang: $("#setLang").value });
  } catch (e) {
    log(e.message, "err");
    return;
  }
  location.reload();
});

$("#scan").addEventListener("click", scan);
$("#dir").addEventListener("keydown", function (e) { if (e.key === "Enter") scan(); });
$("#all").addEventListener("change", function () {
  selected = $("#all").checked ? new Set(rows.map(function (r) { return r.path; })) : new Set();
  render();
});
$("#doXlsx").addEventListener("click", function () { doExport("xlsx"); });
$("#doCsv").addEventListener("click", function () { doExport("csv"); });
$("#doSpan").addEventListener("click", doSpan);
$("#doProtocol").addEventListener("click", doProtocol);
$("#doCreate").addEventListener("click", doCreate);
$("#doPrintAll").addEventListener("click", printAll);
$("#doTransform").addEventListener("click", doTransform);
$("#doMeasure").addEventListener("click", doMeasure);
document.querySelectorAll("[data-pick]").forEach(function (b) {
  b.addEventListener("click", function () {
    var id = b.getAttribute("data-pick");
    if (id === "repLogoPath") {
      pick("image", id, "Логотип", $("#" + id).value);
      return;
    }
    var isOut = id === "outDir" || id === "eOutDir" || id === "tOutDir" || id === "gOutDir";
    pick(isOut ? "dir" : "save", id, isOut ? "Папка результата" : "Куда сохранить", $("#" + id).value);
  });
});
// ---- registries of OTDR instruments and cables ----
// Presets come from exporter/src/registries.mjs (inlined above); user rows are
// kept in the application profile. The cleaning rules mirror that module.
var REG_KEY = "openstv.registries.v1";
function regText(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 80); }
function regNum(v, min, max) {
  var n = Number(String(v == null ? "" : v).replace(",", "."));
  return isFinite(n) && n >= min && n <= max ? n : null;
}
function regRound(v, d) { var f = Math.pow(10, d); return Math.round(v * f) / f; }
function regNormalize(kind, raw) {
  if (!raw || typeof raw !== "object") return null;
  if (kind === "otdr") {
    var maker = regText(raw.maker), model = regText(raw.model);
    var wave = regNum(raw.wavelengthNm, 800, 1700), ior = regNum(raw.ior, 1, 2);
    if (!maker || !model || wave === null || ior === null) return null;
    return { id: regText(raw.id, 120), maker: maker, model: model, wavelengthNm: Math.round(wave), ior: regRound(ior, 4), builtin: raw.builtin === true };
  }
  var brand = regText(raw.brand), cmaker = regText(raw.maker), fiber = regText(raw.fiberType);
  var a1310 = regNum(raw.att1310, 0, 10), a1550 = regNum(raw.att1550, 0, 10), cior = regNum(raw.ior, 1, 2);
  if ((!brand && !fiber) || a1310 === null || a1550 === null || cior === null) return null;
  return { id: regText(raw.id, 120), brand: brand, maker: cmaker, fiberType: fiber, att1310: regRound(a1310, 3), att1550: regRound(a1550, 3), ior: regRound(cior, 4), builtin: raw.builtin === true };
}
function regNormalizeAll(raw) {
  var src = raw && typeof raw === "object" ? raw : {};
  var out = { otdr: [], cables: [] };
  var seen = {};
  (Array.isArray(src.otdr) ? src.otdr : []).forEach(function (item) {
    var e = regNormalize("otdr", item);
    if (!e || e.builtin) return;
    var key = ("o|" + e.maker + "|" + e.model + "|" + e.wavelengthNm + "|" + e.ior).toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    e.id = "user:otdr:" + (out.otdr.length + 1);
    out.otdr.push(e);
  });
  (Array.isArray(src.cables) ? src.cables : []).forEach(function (item) {
    var e = regNormalize("cables", item);
    if (!e || e.builtin) return;
    var key = ("c|" + e.brand + "|" + e.maker + "|" + e.fiberType + "|" + e.att1310 + "|" + e.att1550 + "|" + e.ior).toLowerCase();
    if (seen[key]) return;
    seen[key] = 1;
    e.id = "user:cable:" + (out.cables.length + 1);
    out.cables.push(e);
  });
  return out;
}
// User rows live in stateDir()/openstv-registries.json (loaded by loadProfile()).
var registryCustom = { otdr: [], cables: [] };
function saveRegistries() {
  saveProfile("registries", registryCustom).catch(function (e) { log(e.message, "err"); });
}
function mergedRegistries() {
  return { otdr: OTDR_PRESETS.concat(registryCustom.otdr), cables: CABLE_PRESETS.concat(registryCustom.cables) };
}
function registryById(kind, id) {
  if (!id) return null;
  var all = mergedRegistries();
  var list = kind === "otdr" ? all.otdr : all.cables;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function registryLabel(kind, e) {
  if (kind === "otdr") return e.maker + " " + e.model + " · " + e.wavelengthNm + " нм";
  return (e.brand || e.fiberType) + (e.fiberType && e.brand ? " · " + e.fiberType : "");
}
function regCell(tr, text, cls) {
  var td = document.createElement("td");
  if (cls) td.className = cls;
  td.textContent = text;
  tr.appendChild(td);
  return td;
}
function renderRegistryTable(kind, tbody, entries) {
  tbody.innerHTML = "";
  entries.forEach(function (e) {
    var tr = document.createElement("tr");
    if (kind === "otdr") {
      regCell(tr, e.maker);
      regCell(tr, e.model);
      regCell(tr, String(e.wavelengthNm), "r");
      regCell(tr, e.ior.toFixed(4), "r");
    } else {
      regCell(tr, e.brand || "—");
      regCell(tr, e.maker || "—");
      regCell(tr, e.fiberType || "—");
      regCell(tr, e.att1310.toFixed(3), "r");
      regCell(tr, e.att1550.toFixed(3), "r");
      regCell(tr, e.ior.toFixed(4), "r");
    }
    regCell(tr, e.builtin ? "Встроенная" : "Моя");
    var td = document.createElement("td");
    td.className = "c";
    var b = document.createElement("button");
    b.textContent = "✕";
    b.title = "Удалить запись";
    b.disabled = !!e.builtin;
    b.addEventListener("click", function () {
      registryCustom[kind] = registryCustom[kind].filter(function (x) { return x.id !== e.id; });
      registryCustom = regNormalizeAll(registryCustom);
      saveRegistries();
      renderRegistries();
      log("Запись реестра удалена", "ok");
    });
    td.appendChild(b);
    tr.appendChild(td);
    tbody.appendChild(tr);
  });
  if (!entries.length) {
    var empty = document.createElement("tr");
    var cellEl = document.createElement("td");
    cellEl.colSpan = kind === "otdr" ? 6 : 8;
    cellEl.className = "muted";
    cellEl.textContent = "Нет записей";
    empty.appendChild(cellEl);
    tbody.appendChild(empty);
  }
}
function fillRegistrySelect(sel, kind, emptyLabel) {
  if (!sel) return;
  var prev = sel.value;
  var entries = kind === "otdr" ? mergedRegistries().otdr : mergedRegistries().cables;
  sel.innerHTML = "";
  var empty = document.createElement("option");
  empty.value = "";
  empty.textContent = emptyLabel;
  sel.appendChild(empty);
  entries.forEach(function (e) {
    var op = document.createElement("option");
    op.value = e.id;
    op.textContent = registryLabel(kind, e);
    sel.appendChild(op);
  });
  if (prev && entries.some(function (e) { return e.id === prev; })) sel.value = prev;
}
function fillRegistryPickers() {
  fillRegistrySelect($("#gOtdrPick"), "otdr", "— вручную —");
  fillRegistrySelect($("#gCablePick"), "cables", "— вручную —");
  fillRegistrySelect($("#batchOtdrPick"), "otdr", "— не менять —");
  fillRegistrySelect($("#batchCablePick"), "cables", "— не менять —");
  fillRegistrySelect($("#protoCablePick"), "cables", "— вручную —");
}
function renderRegistries() {
  var all = mergedRegistries();
  renderRegistryTable("otdr", $("#regOtdrRows"), all.otdr);
  renderRegistryTable("cables", $("#regCableRows"), all.cables);
  fillRegistryPickers();
}
$("#regOtdrAdd").addEventListener("click", function () {
  var entry = regNormalize("otdr", {
    maker: $("#regOtdrMaker").value,
    model: $("#regOtdrModel").value,
    wavelengthNm: $("#regOtdrWave").value,
    ior: $("#regOtdrIor").value
  });
  if (!entry) { log("Заполните производителя, модель, длину волны и IOR", "err"); return; }
  var duplicate = registryCustom.otdr.some(function (e) {
    return e.maker.toLowerCase() === entry.maker.toLowerCase() && e.model.toLowerCase() === entry.model.toLowerCase() &&
      e.wavelengthNm === entry.wavelengthNm && e.ior === entry.ior;
  });
  if (duplicate) { log("Такая запись уже есть", "warn"); return; }
  registryCustom.otdr.push(entry);
  registryCustom = regNormalizeAll(registryCustom);
  saveRegistries();
  renderRegistries();
  log("Прибор добавлен в реестр", "ok");
});
$("#regCableAdd").addEventListener("click", function () {
  var entry = regNormalize("cables", {
    brand: $("#regCableBrand").value,
    maker: $("#regCableMaker").value,
    fiberType: $("#regCableFiber").value,
    att1310: $("#regCable1310").value,
    att1550: $("#regCable1550").value,
    ior: $("#regCableIor").value
  });
  if (!entry) { log("Заполните марку или тип волокна, затухание и IOR", "err"); return; }
  var duplicate = registryCustom.cables.some(function (e) {
    return e.brand.toLowerCase() === entry.brand.toLowerCase() && e.maker.toLowerCase() === entry.maker.toLowerCase() &&
      e.fiberType.toLowerCase() === entry.fiberType.toLowerCase() && e.att1310 === entry.att1310 &&
      e.att1550 === entry.att1550 && e.ior === entry.ior;
  });
  if (duplicate) { log("Такая запись уже есть", "warn"); return; }
  registryCustom.cables.push(entry);
  registryCustom = regNormalizeAll(registryCustom);
  saveRegistries();
  renderRegistries();
  log("Кабель добавлен в реестр", "ok");
});
$("#regExport").addEventListener("click", async function () {
  var data = { version: 1, otdr: [], cables: [] };
  registryCustom.otdr.forEach(function (e) {
    data.otdr.push({ maker: e.maker, model: e.model, wavelengthNm: e.wavelengthNm, ior: e.ior });
  });
  registryCustom.cables.forEach(function (e) {
    data.cables.push({ brand: e.brand, maker: e.maker, fiberType: e.fiberType, att1310: e.att1310, att1550: e.att1550, ior: e.ior });
  });
  try {
    var folder = view ? view.path.replace(/[\\/][^\\/]+$/, "") : $("#dir").value.trim();
    var def = (folder ? folder + "\\\\" : "") + "openstv-registries.json";
    var picked = await api("/api/browse", { kind: "save", title: "Куда сохранить реестры", default: def });
    if (!picked.path) { log("Экспорт отменён", "warn"); return; }
    var j = await api("/api/registries", { out: picked.path, json: JSON.stringify(data) });
    log("Реестры сохранены: " + j.out, "ok");
  } catch (e) {
    log("Не удалось сохранить реестры: " + e.message, "err");
  }
});
$("#regImport").addEventListener("click", function () { $("#regImportFile").click(); });
$("#regImportFile").addEventListener("change", function () {
  var file = this.files && this.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(String(reader.result || ""));
      if (Array.isArray(data)) data = { otdr: data, cables: [] };
      var incoming = regNormalizeAll(data);
      registryCustom = regNormalizeAll({
        otdr: registryCustom.otdr.concat(incoming.otdr),
        cables: registryCustom.cables.concat(incoming.cables)
      });
      saveRegistries();
      renderRegistries();
      log("Импортировано записей: " + (incoming.otdr.length + incoming.cables.length), "ok");
    } catch (e) {
      log("Не удалось прочитать JSON: " + e.message, "err");
    }
  };
  reader.readAsText(file, "utf-8");
  this.value = "";
});
$("#regClear").addEventListener("click", function () {
  if (!registryCustom.otdr.length && !registryCustom.cables.length) { log("Своих записей нет", "warn"); return; }
  if (!confirm("Удалить все свои записи из реестров?")) return;
  registryCustom = { otdr: [], cables: [] };
  saveRegistries();
  renderRegistries();
  log("Свои записи удалены", "ok");
});
$("#gOtdrPick").addEventListener("change", function () {
  var e = registryById("otdr", this.value);
  if (!e) return;
  $("#gWave").value = e.wavelengthNm;
  $("#gIor").value = e.ior.toFixed(4);
});
function applyCablePick(select, brandInput, slopeInput) {
  var c = registryById("cables", select.value);
  if (!c) return;
  if (brandInput) brandInput.value = c.brand || c.fiberType;
  if (slopeInput) {
    var wave = parseInt($("#gWave").value, 10) || 1310;
    slopeInput.value = (wave === 1310 ? c.att1310 : c.att1550).toFixed(3);
  }
}
$("#gCablePick").addEventListener("change", function () {
  applyCablePick(this, $("#gCable"), $("#gSlope"));
});
$("#batchOtdrPick").addEventListener("change", function () {
  var e = registryById("otdr", this.value);
  if (e) $("#ior").value = e.ior.toFixed(4);
});
$("#batchCablePick").addEventListener("change", function () {
  var c = registryById("cables", this.value);
  if (c) $("#cable").value = c.brand || c.fiberType;
});
function applyProtoCable() {
  var c = registryById("cables", $("#protoCablePick").value);
  if (!c) return;
  $("#protoCable").value = c.brand || c.fiberType;
  var wave = parseInt($("#protoWave").value, 10) || 1550;
  $("#protoNorm").value = (wave === 1310 ? c.att1310 : c.att1550).toFixed(2);
}
$("#protoCablePick").addEventListener("change", applyProtoCable);
$("#protoWave").addEventListener("change", function () {
  if ($("#protoCablePick").value) applyProtoCable();
});

log("Готово к работе. Выберите папку и нажмите «Сканировать».");

// Persist the working folders and form values between runs. The page sends them
// to the local server, which stores the profile in stateDir(); localStorage is
// read once, only to migrate values saved by older versions.
var SETTINGS_KEY = "openstv.settings.v1";
var settingsTimer = null;
// Until the profile is read, a write would replace the stored values with the
// defaults visible at startup. Such an early change is remembered and saved
// right after the profile is applied.
var profileReady = false;
var settingsDirty = false;
function collectSettings() {
  var s = {};
  ["dir", "outDir", "tOutDir", "protoOrg", "protoObject", "protoCable", "protoNorm",
    "protoKind", "protoOut", "xlsxOut", "csvOut", "spanOut",
    "gRange", "gPoints", "gWave", "gPulse", "gIor", "gSlope", "gCable",
    "gFiber", "gOperator", "gName", "gOutDir", "spanA", "spanB", "setUnits",
    "thSplice1310", "thRefl1310", "thSplice1550", "thRefl1550", "thSpliceOther", "thReflOther",
    "repHeader", "repExtra", "repFooter", "repLogoPath"].forEach(function (id) {
    var el = $("#" + id);
    if (el) s[id] = el.value;
  });
  ["rec", "setFiles", "setLsa", "setRatio", "setGrid", "setEventMarks", "setNavigator", "setRecalcCrc", "setExperimental", "lsa",
    "xlsxCharts", "setEventLimits", "repFileName", "repWorkInfo", "repStartEnd", "repOperator", "repComment",
    "repThresholds", "repCursors", "repLocalTime"].forEach(function (id) {
    var el = $("#" + id);
    if (el) s[id] = !!el.checked;
  });
  return s;
}
function saveProfile(name, data) {
  return api("/api/profile", { name: name, data: data });
}
function saveSettings() {
  try {
    if (!profileReady) { settingsDirty = true; return; }
    var s = collectSettings();
    // Input events fire per keystroke; one write per idle pause is enough and
    // keeps the profile file from being rewritten dozens of times a second.
    if (settingsTimer) clearTimeout(settingsTimer);
    settingsTimer = setTimeout(function () {
      settingsTimer = null;
      saveProfile("settings", s).catch(function () {});
    }, 300);
  } catch (e) {}
}
// Closing the window within the debounce pause must not lose the last change:
// sendBeacon survives the unload, and the token may travel in the query string.
window.addEventListener("pagehide", function () {
  if (!settingsTimer || !profileReady) return;
  clearTimeout(settingsTimer);
  settingsTimer = null;
  try {
    var body = JSON.stringify({ name: "settings", data: collectSettings() });
    navigator.sendBeacon("/api/profile?token=" + encodeURIComponent(TOKEN), new Blob([body], { type: "application/json" }));
  } catch (e) {}
});
function applySettings(s) {
  Object.keys(s).forEach(function (id) {
    var el = $("#" + id);
    if (!el) return;
    if (el.type === "checkbox") el.checked = !!s[id];
    else el.value = s[id];
  });
  if (s.setFiles === false) $("#work").classList.add("nofiles");
  $("#setRatio").checked = !!s.setRatio;
  applyExperimental();
  applyRatio();
  $("#lsa").checked = !!s.lsa;
  $("#setLsa").checked = $("#lsa").checked;
  refreshUnits();
}
function readLegacy(key) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    var data = JSON.parse(raw);
    return data && typeof data === "object" ? data : null;
  } catch (e) {
    return null;
  }
}
function dropLegacy(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}
// The key is removed only after the file was written, so a failed migration is
// retried on the next start instead of losing the user's settings.
async function migrateLegacy(key, kind, normalize) {
  var data = readLegacy(key);
  if (!data) { dropLegacy(key); return null; }
  var value = normalize ? normalize(data) : data;
  try {
    var j = await saveProfile(kind, value);
    if (j && j.ok) dropLegacy(key);
  } catch (e) {}
  return value;
}
async function loadProfile() {
  var j = null;
  try {
    var r = await fetch("/api/profile", { headers: { "x-openstv-token": TOKEN } });
    if (r.ok) j = await r.json();
  } catch (e) {}
  var settings = j && j.settings;
  var registries = j && j.registries;
  // The file wins; a leftover browser key is removed so it cannot come back if
  // the file is deleted later.
  if (!settings) settings = await migrateLegacy(SETTINGS_KEY, "settings", null);
  else dropLegacy(SETTINGS_KEY);
  if (settings) applySettings(settings);
  if (!registries) registries = await migrateLegacy(REG_KEY, "registries", regNormalizeAll);
  else dropLegacy(REG_KEY);
  if (registries) {
    registryCustom = regNormalizeAll(registries);
    renderRegistries();
  }
  profileReady = true;
  if (settingsDirty) { settingsDirty = false; saveSettings(); }
}
loadProfile();
renderRegistries();

// A .sor double-click starts the desktop shell with ?open=<path>, and a second
// double-click forwards the path to the running window. Both end up here.
window.openstvOpenFile = function (path) {
  if (typeof path === "string" && path) scanFiles([path]);
};
(function openFromQuery() {
  try {
    var requested = new URLSearchParams(location.search).get("open");
    if (requested) scanFiles([requested]);
  } catch (e) {}
})();

// "Keep the previous version" is stored on disk, not in localStorage: the NSIS
// launcher reads the marker before the interface starts, so a browser setting
// would be too late. The checkbox is hidden when the launcher is unavailable.
function syncKeepPrev(keep, supported) {
  var box = $("#setKeepPrev"), row = $("#setKeepPrevRow"), hint = $("#setKeepPrevHint");
  if (!box) return;
  if (!supported) {
    if (row) row.hidden = true;
    if (hint) hint.hidden = true;
    return;
  }
  box.checked = !!keep;
}
async function loadLauncherSetting() {
  try {
    var r = await fetch("/api/ping", { headers: { "x-openstv-token": TOKEN } });
    var j = await r.json();
    syncKeepPrev(j.keepPrevious, j.launcher !== false);
  } catch (e) {}
}
$("#setKeepPrev").addEventListener("change", async function () {
  var box = this, keep = box.checked;
  try {
    var j = await api("/api/keep-previous", { keep: keep });
    box.checked = !!j.keepPrevious;
    log(j.keepPrevious ? "Предыдущая версия будет сохранена" : "Старые версии будут удалены при следующем запуске", "ok");
  } catch (e) {
    box.checked = !keep;
    log(e.message, "err");
  }
});
loadLauncherSetting();

["input", "select", "change"].forEach(function (evt) {
  document.addEventListener(evt, function (e) {
    if (e.target && e.target.id && e.target.closest(".work, .menubar, .statusbar, .overlay")) saveSettings();
  }, true);
});
</script>
</body>
</html>`;

// English text for the interface template. Keys are exact Russian phrases from
// PAGE_RU; the replacement below is word-boundary aware, so a short key (such
// as "Файл") can never eat the stem of a longer word ("Файлов").
const PAGE_EN = [
  ["Реестры OTDR и кабелей…", "OTDR and cable registries…"],
  ["Реестры OTDR и кабелей", "OTDR and cable registries"],
  ["Реестр OTDR", "OTDR registry"],
  ["Реестр кабелей", "Cable registry"],
  ["Прибор из реестра", "Instrument from registry"],
  ["Кабель из реестра", "Cable from registry"],
  ["— вручную —", "— enter manually —"],
  ["— не менять —", "— keep unchanged —"],
  ["Длина волны для нормы", "Wavelength for the standard"],
  ["Производитель", "Manufacturer"],
  ["Модель", "Model"],
  ["Марка", "Brand"],
  ["Тип волокна", "Fibre type"],
  ["Затухание 1310, дБ/км", "Attenuation 1310, dB/km"],
  ["Затухание 1550, дБ/км", "Attenuation 1550, dB/km"],
  ["1310, дБ/км", "1310, dB/km"],
  ["1550, дБ/км", "1550, dB/km"],
  ["Добавить прибор", "Add instrument"],
  ["Добавить кабель", "Add cable"],
  ["Источник", "Source"],
  ["Встроенная", "Built-in"],
  ["Моя", "Mine"],
  ["Удалить запись", "Delete entry"],
  ["Нет записей", "No entries"],
  ["Экспорт JSON…", "Export JSON…"],
  ["Импорт JSON…", "Import JSON…"],
  ["Удалить мои записи", "Delete my entries"],
  ["Встроенные записи изменить нельзя. Свои записи хранятся в профиле приложения и не попадают в файлы трасс.", "Built-in entries cannot be changed. Your entries are stored in the application profile and never written to trace files."],
  ["Заполните производителя, модель, длину волны и IOR", "Fill in the manufacturer, model, wavelength and IOR"],
  ["Заполните марку или тип волокна, затухание и IOR", "Fill in the brand or fibre type, attenuation and IOR"],
  ["Такая запись уже есть", "This entry already exists"],
  ["Прибор добавлен в реестр", "Instrument added to the registry"],
  ["Кабель добавлен в реестр", "Cable added to the registry"],
  ["Куда сохранить реестры", "Where to save the registries"],
  ["Реестры сохранены: ", "Registries saved: "],
  ["Не удалось сохранить реестры: ", "Could not save the registries: "],
  ["Импортировано записей: ", "Entries imported: "],
  ["Не удалось прочитать JSON: ", "Could not read the JSON: "],
  ["Своих записей нет", "You have no entries"],
  ["Удалить все свои записи из реестров?", "Delete all your registry entries?"],
  ["Свои записи удалены", "Your entries were deleted"],
  ["Запись реестра удалена", "Registry entry deleted"],
  ["Графики в отчёте", "Charts in the report"],
  ["Для больших выборок отключите графики, чтобы уменьшить объём памяти.", "For large batches, turn off charts to reduce the memory footprint."],
  ["Выбрано", "Selected"],
  ["трасс: отключите графики в отчёте, чтобы уменьшить объём памяти", "traces: turn off charts in the report to reduce the memory footprint"],
  ["Предыдущая версия будет сохранена", "The previous version will be kept"],
  ["Старые версии будут удалены при следующем запуске", "Older versions will be deleted at the next launch"],
  ["хранить предыдущую версию после обновления", "keep the previous version after an update"],
  ["Если выключено, каталоги старых версий удаляются при следующем запуске.", "When off, folders of older versions are deleted at the next launch."],
  ["Показать или скрыть список файлов", "Show or hide the file list"],
  ["Настройки интерфейса хранятся локально в профиле приложения. Язык применяется сразу после перезагрузки страницы.", "Interface settings are stored locally in the application profile. The language is applied after the page reloads."],
  ["Пороги событий", "Event thresholds"],
  ["Настройки отчёта…", "Report settings…"],
  ["Настройки отчёта", "Report settings"],
  ["Включить в отчёт", "Include in the report"],
  ["Информация о работе", "Work information"],
  ["Начало и конец", "Start and end"],
  ["Пороговые значения", "Threshold values"],
  ["Информация о курсорах", "Cursor information"],
  ["локальное время", "local time"],
  ["Надпись в начале отчёта", "Heading at the start of the report"],
  ["например, ООО «Связь»", "for example, Acme Ltd"],
  ["Дополнительная информация", "Additional information"],
  ["Подпись в конце отчёта", "Signature at the end of the report"],
  ["должность, фамилия", "position, name"],
  ["Логотип вставляется в Excel и печать. PNG или JPEG до 4 МБ.", "The logo is inserted into Excel and printing. PNG or JPEG up to 4 MB."],
  ["Логотип", "Logo"],
  ["PNG или JPEG", "PNG or JPEG"],
  ["Убрать", "Remove"],
  ["Отмена", "Cancel"],
  ["Курсор A", "Cursor A"],
  ["Курсор B", "Cursor B"],
  ["Другое", "Other"],
  ["отмечать события, превышающие пороги", "flag events above the thresholds"],
  ["Сварка, дБ", "Splice, dB"],
  ["включать превышения в отчёт", "include exceedances in the report"],
  ["Значения по умолчанию", "Default values"],
  ["Отражение задаётся отрицательным (например, −50 дБ): событие отмечается, если отражение сильнее порога.", "Reflection is entered as a negative value (for example, −50 dB): an event is flagged when its reflection is stronger than the limit."],
  ["Порог сварки", "Splice threshold"],
  ["Порог отражения", "Reflection threshold"],
  ["превышение порога: ", "threshold exceeded: "],
  ["превышения: ", "exceedances: "],
  ["превышений нет", "no exceedances"],
  ["сварка", "splice"],
  ["отражение", "reflection"],
  ["Созданная трасса — моделирование; используйте её для проверки отчётов и печати.", "The created trace is simulated; use it to check reports and printing."],
  ["События: км; потери, дБ; отражение, дБ; комментарий — по одной строке", "Events: km; loss, dB; reflection, dB; comment — one per line"],
  ["Перетаскивание файлов работает в оконной версии OpenSTV: браузер не отдаёт путь к файлу", "Drag and drop works in the OpenSTV desktop app: a browser does not expose the file path"],
  ["Для шумоподавления нужен участок между A и B не короче 10 точек", "Denoising needs a span between A and B of at least 10 points"],
  ["Линейная аппроксимация наклона между курсорами", "Linear slope approximation between cursors"],
  ["Разнесите курсоры A и B: обрезка идёт по их положению", "Move cursors A and B apart: cropping uses their positions"],
  ["щелчок — выбрать событие и поставить курсор A, Shift+щелчок — курсор B", "click — select the event and set cursor A, Shift+click — cursor B"],
  ["щелчок по графику задаёт уровень в этой точке", "click the chart to set the level at that point"],
  ["Просмотр, редактирование и пакетная обработка OTDR-трасс (SOR/Bellcore).", "Viewing, editing and batch processing of OTDR traces (SOR/Bellcore)."],
  ["Правка паспорта и событий, обрезка, шумоподавление, правка графика.", "Editing trace details and events, cropping, denoising, trace editing."],
  ["Excel/CSV, печать и PDF, протоколы ВОЛС, отчёт по участку A→B.", "Excel/CSV, printing and PDF, fibre link protocols, A→B span report."],
  ["Создание новых трасс, двунаправленный режим, пакетные преобразования.", "Creating new traces, bidirectional mode, batch transforms."],
  ["Просмотр рефлектограмм, курсоры A/B, зум, события.", "Reflectograms, A/B cursors, zoom, events."],
  ["Готово к работе. Выберите папку и нажмите «Сканировать».", "Ready. Choose a folder and click Scan."],
  ["OpenSTV остановлен. Это окно можно закрыть.", "OpenSTV has stopped. You can close this window."],
  ["Открыть папку с файлом", "Open containing folder"],
  ["Открыть файлы трасс", "Open trace files"],
  ["Открыть файлы…", "Open files…"],
  ["Открыть папку…", "Open folder…"],
  ["Создать трассу…", "Create trace…"],
  ["Создать трассу", "Create trace"],
  ["Сохранить изменённую копию", "Save edited copy"],
  ["Закрыть трассу", "Close trace"],
  ["Таблица файлов", "File list"],
  ["Таблица событий в CSV", "Events table as CSV"],
  ["Показать всю трассу", "Show whole trace"],
  ["Отчёт по трассам в Excel", "Excel trace report"],
  ["Печать текущей трассы", "Print current trace"],
  ["Печать всех выбранных", "Print selected traces"],
  ["Отчёт по участку A→B", "A→B span report"],
  ["Протокол ВОЛС…", "Fibre link protocol…"],
  ["Пакетное преобразование…", "Batch transform…"],
  ["Параметры измерения…", "Measurement settings…"],
  ["Свойства трассы и события…", "Trace and event properties…"],
  ["Свойства трассы и события", "Trace and event properties"],
  ["Двунаправленный режим", "Bidirectional mode"],
  ["Обрезать по A/B", "Crop to A/B"],
  ["Шумоподавитель A/B", "Denoise A/B"],
  ["Шумоподавить A/B", "Denoise A/B"],
  ["Правка графика: включена", "Trace editing: on"],
  ["Правка графика сохранена: ", "Trace edit saved: "],
  ["Правка графика", "Edit trace"],
  ["Что умеет OpenSTV", "What OpenSTV can do"],
  ["О программе", "About"],
  ["Печать / PDF по выбранным", "Print / PDF selected"],
  ["Печать / PDF", "Print / PDF"],
  ["Показать всю трассу", "Show whole trace"],
  ["Зум 1:1", "Zoom 1:1"],
  ["Зум +", "Zoom +"],
  ["Зум −", "Zoom −"],
  ["Приблизить", "Zoom in"],
  ["Отдалить", "Zoom out"],
  ["Папка с трассами или файл", "Folder with traces or a file"],
  ["Выбрать один или несколько файлов", "Choose one or more files"],
  ["Выбрать папку", "Choose folder"],
  ["Сканировать папку", "Scan folder"],
  ["Папка не выбрана", "No folder selected"],
  ["Окно данных, км", "Data window, km"],
  ["Дистанция, м", "Distance, m"],
  ["Дистанция, км", "Distance, km"],
  ["Затухание, дБ/км", "Attenuation, dB/km"],
  ["Отражение, дБ", "Reflection, dB"],
  ["Потери, дБ", "Loss, dB"],
  ["Длина волны, нм", "Wavelength, nm"],
  ["Импульс, нс", "Pulse, ns"],
  ["Время накопления, с", "Averaging time, s"],
  ["Ширина сглаживания, точек", "Smoothing width, points"],
  ["Курсоры: —", "Cursors: —"],
  ["Курсоры: A: ", "Cursors: A: "],
  ["обратная трасса", "reverse trace"],
  ["Двунаправленное сравнение", "Bidirectional comparison"],
  ["Отражение пр./обр.", "Reflection fwd/rev"],
  ["Прямые, дБ", "Forward, dB"],
  ["Обратные, дБ", "Reverse, dB"],
  ["Средние, дБ", "Average, dB"],
  ["Параметры измерения записаны: ", "Measurement settings written: "],
  ["Параметры измерения…", "Measurement settings…"],
  ["Параметры", "Parameters"],
  ["Изменить ширину панели файлов", "Resize the file list"],
  ["Изменить ширину панели параметров", "Resize the parameters panel"],
  ["Изменить высоту таблицы событий", "Resize the event table"],
  ["Расстояние, км", "Distance, km"],
  ["Расстояние, м", "Distance, m"],
  ["Дата и время (UTC)", "Date and time (UTC)"],
  ["Дата измерения (UTC)", "Measurement date (UTC)"],
  ["Дата измерения", "Measurement date"],
  ["Показатель преломления", "Refractive index"],
  ["Начало (A)", "Start (A)"],
  ["Конец (B)", "End (B)"],
  ["Серийный номер", "Serial number"],
  ["Паспорт трассы", "Trace details"],
  ["Операции с трассой", "Trace operations"],
  ["Куда сохранить копию", "Where to save the copy"],
  ["Куда сохранить результат", "Where to save the result"],
  ["Куда сохранить отчёт", "Where to save the report"],
  ["Куда сохранить", "Where to save"],
  ["рядом с исходным файлом", "next to the source file"],
  ["Сохранена копия: ", "Copy saved: "],
  ["Сохранённые поля сброшены", "Saved fields reset"],
  ["Сбросить сохранённые поля", "Reset saved fields"],
  ["Сохранить выбранное", "Save selected"],
  ["Удалить выбранное", "Delete selected"],
  ["Сохранить правку", "Save edit"],
  ["Автоподбор обратной", "Auto-match reverse"],
  ["только план (dry-run)", "plan only (dry-run)"],
  ["Применить параметры измерения", "Apply measurement settings"],
  ["Применить к выбранным", "Apply to selected"],
  ["Папка результата", "Output folder"],
  ["Сдвиг даты, суток", "Date shift, days"],
  ["Волокна с номера", "Fibres starting at"],
  ["Шаблон имени файла", "File name template"],
  ["Отчёты и документация", "Reports and documentation"],
  ["Отчёты и протоколы", "Reports and protocols"],
  ["Экспорт Excel по выбранным", "Export selected to Excel"],
  ["Экспорт CSV по выбранным", "Export selected to CSV"],
  ["Excel и CSV", "Excel and CSV"],
  ["Excel-файл", "Excel file"],
  ["CSV-файл", "CSV file"],
  ["Участок A→B (GPON)", "A→B span (GPON)"],
  ["или км", "or km"],
  ["или м", "or m"],
  ["Отчёт по участку в Excel", "Excel span report"],
  ["Протокол ВОЛС (РД 45.156-2000)", "Fibre link protocol (RD 45.156-2000)"],
  ["ВОЛС-РД-4 — затухание волокон", "FOC-RD-4 — fibre attenuation"],
  ["ВОЛС-РД-6 — рефлектометрия", "FOC-RD-6 — reflectometry"],
  ["ВОЛС-ПТЭ-8 — приёмка участка", "FOC-PTE-8 — span acceptance"],
  ["потери конечного события: не задано", "far-end loss: not set"],
  ["потери конечного события: включать в итог", "far-end loss: include in total"],
  ["потери конечного события: не включать", "far-end loss: exclude from total"],
  ["задать по норме", "set by standard"],
  ["Объект / участок", "Site / span"],
  ["Создать протокол", "Create protocol"],
  ["Создание новой рефлектограммы", "Create a new reflectogram"],
  ["Смоделированная трасса", "Simulated trace"],
  ["куда записать", "where to write"],
  ["Имя файла", "File name"],
  ["показывать таблицу файлов", "show the file list"],
  ["LSA: линейная аппроксимация наклона", "LSA: linear slope approximation"],
  ["пропорции графика 4:1 (иначе 1:1)", "chart aspect 4:1 (otherwise 1:1)"],
  ["сетка графика", "chart grid"],
  ["номера событий на графике", "event numbers on the chart"],
  ["дописывать CRC приборов, которые её не пишут", "fill in a CRC for instruments that never write one"],
  ["экспериментальные функции (автопоиск событий)", "experimental features (event auto-detection)"],
  [
    "Автопоиск событий — экспериментальная функция: на реальных трассах возможны ложные события и неверный конец волокна. Найденную таблицу событий обязательно проверяет оператор; отчёт не выносит вердикт «годен» или «не годен».",
    "Event auto-detection is an experimental feature: real traces may produce false events and a wrong fibre end. The operator must verify the detected event table; the report never gives a pass or fail verdict.",
  ],
  ["Автопоиск (эксперим.)", "Auto-detect (experimental)"],
  ["Найти события по трассе и заменить таблицу", "Find events on the trace and replace the table"],
  [
    "Автопоиск — экспериментальная функция: возможны ложные события и неверный конец волокна. Заменить таблицу событий результатом автопоиска?",
    "Auto-detection is an experimental feature: false events and a wrong fibre end are possible. Replace the event table with the detected one?",
  ],
  [
    "Автопоиск событий — экспериментальная функция: включите её в настройках",
    "Event auto-detection is an experimental feature: enable it in the settings",
  ],
  ["0; 0.3; -50; разъём&#10;1.5; 0.25; -60; муфта", "0; 0.3; -50; connector&#10;1.5; 0.25; -60; splice"],
  ["Отпустите файлы или папку с трассами", "Drop files or a folder with traces"],
  ["выбрано событие №", "event No. "],
  ["новое событие", "new event"],
  ["Сначала выберите событие в таблице", "Select an event in the table first"],
  ["Удалить событие №", "Delete event No. "],
  ["События сохранены: ", "Events saved: "],
  ["сводка прибора не пересчитана", "instrument summary not recalculated"],
  ["изменено точек: ", "points changed: "],
  ["Обрезано: ", "Cropped: "],
  ["Шумоподавление: ", "Denoised: "],
  ["Обратная подобрана: ", "Reverse trace matched: "],
  ["Двунаправленный режим: ", "Bidirectional mode: "],
  ["Выберите обратную трассу", "Choose the reverse trace"],
  ["Протокол рефлектограммы: ", "Reflectogram report: "],
  ["OpenSTV __VERSION__ · сформировано ", "OpenSTV __VERSION__ · generated "],
  ["Рефлектограмма", "Reflectogram"],
  ["Ничего не выбрано", "Nothing selected"],
  ["Печать: ", "Printing: "],
  ["пропущено файлов: ", "files skipped: "],
  ["пропущено: ", "skipped: "],
  ["Показаны первые ", "Showing the first "],
  [" — уточните папку", " — narrow the folder"],
  ["Найдено: ", "Found: "],
  ["Читаю выбранные файлы: ", "Reading selected files: "],
  ["Сканирую ", "Scanning "],
  ["Выберите папку или файлы", "Choose a folder or files"],
  [
    "Сканирование всего диска (или файла в его корне) может занять много времени и открыть доступ ко всем файлам диска. Продолжить?",
    "Scanning a whole disk (or a file in its root) may take a long time and grants access to every file on the disk. Continue?",
  ],
  ["Сканирование отменено", "Scan cancelled"],
  ["Экспорт отменён", "Export cancelled"],
  ["Экспорт: ", "Exporting: "],
  ["Готово: ", "Done: "],
  ["Укажите папку результата", "Specify the output folder"],
  ["Планирую", "Planning"],
  ["Обрабатываю", "Processing"],
  ["Обрабатываю", "Processing"],
  ["Записано", "Written"],
  ["…ещё ", "…and "],
  ["Отчёт по участку: ", "Span report: "],
  ["Протокол: ", "Protocol: "],
  ["Откройте его в Word или распечатайте.", "Open it in Word or print it."],
  ["Строка событий ", "Event line "],
  [": не понимаю расстояние", ": cannot parse the distance"],
  ["Создана трасса: ", "Trace created: "],
  ["Папка с трассами", "Folder with traces"],
  ["Выберите файлы трасс", "Choose trace files"],
  ["Файлов: ", "Files: "],
  [" · выбрано: ", " · selected: "],
  [" · событий: ", " · events: "],
  [" · пропущено: ", " · skipped: "],
  [" · трасс ", " · traces "],
  [" · точек ", " · points "],
  [" · событий ", " · events "],
  [" · всего ", " · total "],
  [" · окно ", " · window "],
  [" · прямая ", " · forward "],
  [" · сопоставлено ", " · matched "],
  [" (допуск ", " (tolerance "],
  ["операции применяются к участку A…B (", "operations apply to the A…B span ("],
  ["пропуск: ", "skipped: "],
  ["Печать / PDF", "Print / PDF"],
  ["Печать", "Print"],
  ["Открыть", "Open"],
  ["Сохранить", "Save"],
  ["Сканировать", "Scan"],
  ["Настройки…", "Settings…"],
  ["Настройки", "Settings"],
  ["Свойства", "Properties"],
  ["Отчёты", "Reports"],
  ["Отчёт", "Report"],
  ["Журнал", "Log"],
  ["Справка", "Help"],
  ["Сервис", "Tools"],
  ["Таблица", "Files"],
  ["Дата", "Date"],
  ["Тип", "Type"],
  ["Событие", "Event"],
  ["События", "Events"],
  ["Автопоиск", "Auto-detect"],
  ["Найти события по трассе и заменить таблицу", "Find events on the trace and replace the table"],
  ["Заменить таблицу событий результатом автопоиска?", "Replace the event table with the auto-detect result?"],
  ["Потери", "Loss"],
  ["Отражение", "Reflection"],
  ["Комментарий", "Comment"],
  ["Кабель", "Cable"],
  ["Волокно", "Fibre"],
  ["Оператор", "Operator"],
  ["Прибор", "Instrument"],
  ["Разрешение", "Resolution"],
  ["Накоплений", "Averages"],
  ["Время накопления", "Averaging time"],
  ["Полные потери", "Total loss"],
  ["Сводка прибора", "Instrument summary"],
  ["сводка прибором не записана", "instrument summary not written"],
  ["приборная, без правок", "instrument, unedited"],
  ["Длина окна данных", "Data window length"],
  ["Длина по данным прибора (n)", "Length from the instrument (n)"],
  ["Число точек", "Points"],
  ["Длина волны", "Wavelength"],
  ["Импульс", "Pulse"],
  ["Формат", "Format"],
  ["Файл", "File"],
  ["Папка", "Folder"],
  ["подпапки", "subfolders"],
  ["Открыть папку", "Open folder"],
  ["Создать трассу", "Create trace"],
  ["Закрыть", "Close"],
  ["Добавить", "Add"],
  ["Точек", "Points"],
  ["ПО", "Software"],
  ["Вид", "View"],
  ["Выход", "Exit"],
  ["№", "No."],
  [" нм", " nm"],
  [" нс", " ns"],
  [" дБ/км", " dB/km"],
  [" дБ", " dB"],
  [" км", " km"],
  [" мм", " mm"],
  [" м", " m"],
  [" с", " s"],
  ["ru-RU", "en-GB"],
  // Fragments that the phrase list above does not cover on its own: dialog
  // headings without an ellipsis, bare units in chart labels, and the two
  // multi-line Help alerts.
  ["Пакетное преобразование", "Batch transform"],
  ["1 или -1", "1 or -1"],
  ["Организация", "Organisation"],
  ["дБ/км", "dB/km"],
  ["Язык / Language", "Language"],
  ["Русский", "Russian"],
  ["не найдена", "not found"],
  ["точек", "points"],
  ["событий", "events"],
  ["трасс", "traces"],
  ["Файлов", "Files"],
  ["Трасс", "Traces"],
  ["План", "Plan"],
  ["ошибок", "errors"],
  ["предупреждений", "warnings"],
  ["CRC OK (стандартная)", "CRC OK (standard)"],
  ["OK (стандартная)", "OK (standard)"],
  ["CRC не подтверждена (вендорская)", "CRC not confirmed (vendor-specific)"],
  ["CRC не записана прибором", "CRC not written by the instrument"],
  ["не записана", "not written"],
  ["CRC отсутствует", "CRC missing"],
  ["CRC пересчитана, исходная была стандартная", "CRC recalculated, the source was standard"],
  ["CRC пересчитана, исходная была EXFO", "CRC recalculated, the source was EXFO"],
  ["CRC пересчитана, исходная была вендорская", "CRC recalculated, the source was vendor-specific"],
  ["CRC пересчитана, прибор её не записывал", "CRC recalculated, the instrument never wrote one"],
  ["CRC пересчитана, исходная отсутствовала", "CRC recalculated, the source had none"],
  ["Целостность", "Integrity"],
  ["структура в порядке", "structure OK"],
  ["структурные предупреждения", "structural warnings"],
  ["структура повреждена", "structure damaged"],
  ["не подтв.", "not confirmed"],
  ["из", "of"],
  ["просмотр рефлектограммы", "reflectogram view"],
  ["Скриншот графика", "Chart screenshot"],
  ["Куда сохранить скриншот", "Where to save the screenshot"],
  ["Сохранение отменено", "Saving cancelled"],
  ["Скриншот графика: ", "Chart screenshot: "],
  ["Не удалось сохранить PNG: ", "Could not save the PNG: "],
  ["Сохранить график в PNG", "Save the chart as PNG"],
  ["навигатор по трассе", "trace navigator"],
  ["Единицы длины", "Length units"],
  ["Километры", "Kilometres"],
  ["Метры", "Metres"],
  ["м", "m"],
  ["км", "km"],
  ["дБ", "dB"],
  [
    "OpenSTV __VERSION__\\nПросмотр, редактирование и пакетная обработка OTDR-трасс (SOR/Bellcore).\\n\\nФайлы SOR читаются напрямую.",
    "OpenSTV __VERSION__\\nViewing, editing and batch processing of OTDR traces (SOR/Bellcore).\\n\\nThe SOR format is read natively.",
  ],
  [
    "Просмотр рефлектограмм, курсоры A/B, зум, события.\\nПравка паспорта и событий, обрезка, шумоподавление, правка графика.\\nExcel/CSV, печать и PDF, протоколы ВОЛС, отчёт по участку A→B.\\nСоздание новых трасс, двунаправленный режим, пакетные преобразования.\\nРеестры OTDR и кабелей.",
    "Reflectograms, A/B cursors, zoom, events.\\nEditing trace details and events, cropping, denoising, trace editing.\\nExcel/CSV, printing and PDF, fibre link protocols, A→B span report.\\nCreating traces, bidirectional mode, batch transforms.\\nOTDR and cable registries.",
  ],
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Longest phrase first: "Открыть файлы…" must win over "Открыть". Whole-word
// boundaries keep a short phrase ("м") from eating the stem of a longer word.
function compilePairs(pairs) {
  return pairs
    .slice()
    .sort((a, b) => b[0].length - a[0].length)
    .map(([ru, en]) => [new RegExp(`(?<![\\p{L}])${escapeRegExp(ru)}(?![\\p{L}])`, "gu"), en]);
}

function translateText(text, compiled) {
  let out = text;
  for (const [re, en] of compiled) out = out.replace(re, en);
  return out;
}

// Only attributes whose value is shown to the user are translated; ids, names,
// values of data-* attributes and the markup itself are never touched.
const PAGE_TEXT_ATTRIBUTES = "title|placeholder|aria-label|alt|value";
const PAGE_ATTRIBUTE_RE = new RegExp(
  `(\\s(?:${PAGE_TEXT_ATTRIBUTES})\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`,
  "gi"
);

function translateTag(tag, compiled) {
  let out = tag.replace(PAGE_ATTRIBUTE_RE, (match, prefix, doubleQuoted, singleQuoted) => {
    const value = doubleQuoted ?? singleQuoted;
    const quote = doubleQuoted === undefined ? "'" : '"';
    return prefix + quote + translateText(value, compiled) + quote;
  });
  // The document language is structural, not a phrase for the dictionary.
  if (/^<html[\s>]/i.test(out)) out = out.replace(/(\slang\s*=\s*)(["'])ru\2/i, "$1$2en$2");
  return out;
}

// The client script is code: translate the contents of string literals only.
// Comments, identifiers and regular expressions must stay byte-for-byte intact,
// otherwise a phrase in a comment (or a Russian word inside a regex) would be
// rewritten into the running program.
const REGEX_BEFORE_PUNCTUATION = new Set(["", "(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "+", "-", "*", "%", "^", "~", "<", ">"]);
const REGEX_BEFORE_WORDS = new Set([
  "return", "typeof", "case", "in", "of", "instanceof", "delete", "void",
  "new", "throw", "else", "do", "yield", "await",
]);

function findTagEnd(html, from) {
  let quote = null;
  for (let i = from; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function translateTemplateChunk(raw, compiled) {
  // A template literal without substitutions is an ordinary piece of text.
  // With ${...}, the expression is code and stays as written.
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const open = raw.indexOf("${", i);
    if (open === -1) {
      out += translateText(raw.slice(i), compiled);
      break;
    }
    out += translateText(raw.slice(i, open), compiled);
    let depth = 1;
    let j = open + 2;
    while (j < raw.length && depth > 0) {
      const ch = raw[j];
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        const quote = ch;
        j += 1;
        while (j < raw.length && raw[j] !== quote) j += raw[j] === "\\" ? 2 : 1;
        j += 1;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      j += 1;
    }
    out += raw.slice(open, j);
    i = j;
  }
  return out;
}

function translateScript(script, compiled) {
  let out = "";
  let i = 0;
  let previous = "";
  const readString = (quote) => {
    let j = i + 1;
    while (j < script.length && script[j] !== quote) {
      if (script[j] === "\\") j += 1;
      j += 1;
    }
    return j;
  };
  const readRegex = () => {
    let j = i + 1;
    let inClass = false;
    while (j < script.length) {
      const ch = script[j];
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) break;
      else if (ch === "\n") break;
      j += 1;
    }
    j += 1;
    while (j < script.length && /[a-z]/i.test(script[j])) j += 1;
    return j;
  };
  while (i < script.length) {
    const ch = script[i];
    if (ch === "/" && script[i + 1] === "/") {
      let j = script.indexOf("\n", i);
      if (j === -1) j = script.length;
      out += script.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "/" && script[i + 1] === "*") {
      let j = script.indexOf("*/", i + 2);
      j = j === -1 ? script.length : j + 2;
      out += script.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = readString(ch);
      out += ch + translateText(script.slice(i + 1, end), compiled) + ch;
      i = end + 1;
      previous = "literal";
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      while (j < script.length && script[j] !== "`") {
        if (script[j] === "\\") j += 1;
        j += 1;
      }
      out += "`" + translateTemplateChunk(script.slice(i + 1, j), compiled) + "`";
      i = j + 1;
      previous = "literal";
      continue;
    }
    if (ch === "/" && (REGEX_BEFORE_PUNCTUATION.has(previous) || REGEX_BEFORE_WORDS.has(previous))) {
      const end = readRegex();
      out += script.slice(i, end);
      i = end;
      previous = "regex";
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(ch)) {
      let j = i + 1;
      while (j < script.length && /[A-Za-z0-9_$]/.test(script[j])) j += 1;
      const word = script.slice(i, j);
      out += word;
      i = j;
      previous = word;
      continue;
    }
    if (!/\s/.test(ch)) previous = ch;
    out += ch;
    i += 1;
  }
  return out;
}

// English is a translation of the Russian template, not a word replacement
// over the whole HTML file: markup text, shown attributes and script string
// literals are translated in their own segments, while comments, tags, CSS,
// attribute names and code keep their exact shape.
export function translatePage(html, pairs) {
  const compiled = compilePairs(pairs);
  let out = "";
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += translateText(html.slice(i), compiled);
      break;
    }
    if (lt > i) out += translateText(html.slice(i, lt), compiled);
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      const stop = end === -1 ? html.length : end + 3;
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }
    const tagEnd = findTagEnd(html, lt + 1);
    if (tagEnd === -1) {
      out += html.slice(lt);
      break;
    }
    const open = html.slice(lt, tagEnd + 1);
    const nameMatch = /^<([A-Za-z][A-Za-z0-9:-]*)/.exec(open);
    if (!nameMatch) {
      // <!doctype ...> and similar declarations carry no interface text.
      out += open;
      i = tagEnd + 1;
      continue;
    }
    const name = nameMatch[1].toLowerCase();
    if (name === "script" || name === "style") {
      const closeRe = new RegExp(`</${name}\\s*>`, "ig");
      closeRe.lastIndex = tagEnd + 1;
      const close = closeRe.exec(html);
      const rawEnd = close ? close.index : html.length;
      const stop = close ? closeRe.lastIndex : html.length;
      const raw = html.slice(tagEnd + 1, rawEnd);
      out += translateTag(open, compiled);
      out += name === "script" ? translateScript(raw, compiled) : raw;
      out += html.slice(rawEnd, stop);
      i = stop;
      continue;
    }
    out += translateTag(open, compiled);
    i = tagEnd + 1;
  }
  return out;
}

let pageEnCache = null;

// Render the interface in the requested language. Russian is the source
// template, so a phrase missing from PAGE_EN stays visible instead of
// disappearing; the test suite asserts that no Cyrillic leaks into English.
export function renderPage(lang) {
  if (normalizeLang(lang) !== "en") return PAGE_RU;
  if (pageEnCache === null) pageEnCache = translatePage(PAGE_RU, PAGE_EN);
  return pageEnCache;
}

export const PAGE = PAGE_RU;
