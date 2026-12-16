// After sign-in, refresh loads all shows and the seats for the selected show.
// Use createConcert to add a show, selectConcert to switch shows and toggleConcert to open or pause bookings.
const $ = (id) => document.getElementById(id);
const all = (selector) => Array.from(document.querySelectorAll(selector));
const icon = (name) =>
  '<svg class="icon" aria-hidden="true"><use href="/icons.svg#' + name + '"/></svg>';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const dateText = (start) => {
  const date = new Date(start).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
  return date + ' · ' + start.slice(11, 16);
};
const price = (n) => 'NT$ ' + n.toLocaleString('en-US');
const statusText = { free: 'Available', held: 'Held', booked: 'Booked' };
all('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
let auth = sessionStorage.sfStaff || '',
  sid = Number(sessionStorage.staffEvent) || undefined;
let data,
  event,
  page = 'overview',
  modal = '',
  detail = '',
  revision = 0,
  busy = false,
  loading = false;
let stamp = '',
  timeout;

function drawArena() {
  let art =
    '<defs><radialGradient id="halo"><stop stop-color="#a09aff" stop-opacity=".5"/><stop offset="1" stop-color="#675aff" stop-opacity="0"/></radialGradient></defs><circle cx="280" cy="144" r="220" fill="url(#halo)"/>';
  for (let i = 0; i < 13; i++) {
    const r = 91 + i * 19;
    const count = 3 + Math.floor(i * 0.54);
    for (let block = 0; block < 5; block++) {
      for (let k = 0; k < count; k++) {
        const angle = -52 + block * 22 + (k / (count - 1)) * 16;
        const glow = (i + block * 3 + k * 7) % 17 === 0;
        const color = glow ? '#fff' : i < 4 ? '#c7c3ff' : i < 9 ? '#978aff' : '#7971dc';
        art +=
          '<rect transform="rotate(' +
          angle +
          ' 280 75)" x="275.75" y="' +
          (75 + r) +
          '" width="8.5" height="10" rx="2.4" fill="' +
          color +
          '" opacity="' +
          (glow ? 1 : 0.96 - i * 0.029) +
          '"/>';
      }
    }
  }
  $('arena').innerHTML =
    art +
    '<path d="M186 109 Q280 177 374 109" fill="none" stroke="#c4b5ff" stroke-width="5" stroke-linecap="round"/><circle cx="280" cy="105" r="9" fill="#fff"/>';
}

// The server checks organizer access for every request to the admin API.
async function api(action, fields = {}) {
  const resp = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session': auth },
    body: JSON.stringify({ action, sid, ...fields }),
    signal: AbortSignal.timeout(9000),
  });
  const result = await resp.json();
  if (!resp.ok) throw Object.assign(new Error(result.error), { status: resp.status });
  return result;
}
function say(text) {
  $('notice').hidden = false;
  $('notice').textContent = text;
  clearTimeout(timeout);
  timeout = setTimeout(() => ($('notice').hidden = true), 3100);
}
function showError(el, text) {
  el.textContent = text;
  el.hidden = !text;
}
function gate(msg = '') {
  auth = '';
  sid = undefined;
  stamp = '';
  data = event = null;
  page = 'overview';
  revision++;
  sessionStorage.removeItem('sfStaff');
  sessionStorage.removeItem('staffEvent');
  closeDialog();
  $('panel').hidden = true;
  $('gate').hidden = false;
  $('access').reset();
  $('access').elements.password.type = 'password';
  $('reveal').setAttribute('aria-pressed', 'false');
  $('reveal').setAttribute('aria-label', 'Show password');
  for (const id of [
    'preview',
    'matches',
    'eventList',
    'map',
    'metrics',
    'title',
    'meta',
    'identity',
    'body',
    'initial',
  ])
    $(id).replaceChildren();
  $('filter').value = '';
  $('notice').hidden = true;
  showError($('accessError'), msg);
}
// Run one action at a time and invalidate earlier query results.
async function task(fn) {
  if (busy) return;
  busy = true;
  revision++;
  const submit = $('access').querySelector('.login');
  submit.disabled = true;
  document.body.classList.add('busy');
  try {
    await fn();
  } catch (e) {
    const text = e.status ? e.message : 'Connection failed. Please try again.';
    if (e.status === 401) gate(text);
    else if (!$('gate').hidden) showError($('accessError'), text);
    else if ($('dialog').open) showError($('issue'), text);
    else say(text);
  } finally {
    busy = false;
    submit.disabled = false;
    document.body.classList.remove('busy');
  }
}
function sync(ok) {
  $('sync').textContent = ok ? 'Live' : 'Reconnecting';
  $('sync').classList.toggle('offline', !ok);
}
// Use a local version number to ignore stale responses after switching shows.
async function refresh(force = false) {
  if (!auth || (!force && (busy || loading || document.hidden))) return;
  loading = true;
  const check = ++revision;
  try {
    const r = await api('state');
    if (check !== revision) return;
    sync(true);
    const signature = JSON.stringify(r);
    if (signature !== stamp || force) {
      const firstLoad = !data;
      data = r;
      stamp = signature;
      sid = r.sid;
      sessionStorage.staffEvent = sid;
      event = r.events.find((e) => e.sid === sid);
      $('gate').hidden = true;
      $('panel').hidden = false;
      if (firstLoad) go('overview');
      render();
    }
  } catch (e) {
    if (check !== revision) return;
    if (e.status === 401) return gate(e.message);
    if (e.status === 403 && sid) {
      sid = undefined;
      return refresh(true);
    }
    sync(false);
    if (!data) gate('Unable to load the dashboard. Please sign in again.');
    else if (force) throw e;
  } finally {
    loading = false;
  }
}
$('access').onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    showError($('accessError'), '');
    const r = await api('login', Object.fromEntries(new FormData(e.currentTarget)));
    auth = r.token;
    sessionStorage.sfStaff = auth;
    $('access').reset();
    await refresh(true);
  });
};
$('reveal').onclick = () => {
  const input = $('access').elements.password;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('reveal').setAttribute('aria-pressed', show);
  $('reveal').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
};
$('logout').onclick = () =>
  task(async () => {
    await api('logout');
    gate();
  });
function go(name) {
  page = name;
  $('filter').value = '';
  for (const b of all('[data-page]')) {
    const active = b.dataset.page === name;
    $(b.dataset.page).hidden = !active;
    if (active) {
      b.setAttribute('aria-current', 'page');
      $('heading').textContent = b.textContent.trim();
    } else b.removeAttribute('aria-current');
  }
  $('selected').hidden = name === 'events';
  if (name === 'list') renderTable();
  window.scrollTo(0, 0);
}
for (const b of all('[data-page]')) b.onclick = () => go(b.dataset.page);
$('all').onclick = () => go('list');

function render() {
  const { name } = data.user;
  $('identity').textContent = name;
  $('initial').textContent = Array.from(name)[0];
  $('role').textContent = 'Organizer';
  $('eventNav').textContent = 'Shows';
  $('allEvents').textContent = 'All shows (' + data.events.length + ')';
  all('.create span').forEach((el) => (el.textContent = 'Add show'));
  $('title').textContent = event.title;
  $('meta').innerHTML =
    icon('calendar-days') +
    dateText(event.start) +
    '<span></span>' +
    icon('map-pin') +
    esc(data.venue.name);
  $('status').className = 'label ' + (event.opened ? 'on' : 'off');
  $('status').textContent = event.opened ? 'Open' : 'Paused';
  $('toggle').innerHTML =
    icon(event.opened ? 'lock' : 'lock-open') + (event.opened ? 'Pause bookings' : 'Open bookings');
  $('target').textContent = data.venue.label;
  $('filter').placeholder = 'Search by name, username or seat';
  const { total, booked, held } = event;
  const items = [
    ['armchair', 'Total seats', total],
    ['circle-check', 'Booked', booked],
    ['timer', 'Held', held],
    ['ticket', 'Available', total - booked - held],
  ];
  $('metrics').innerHTML = items
    .map(
      ([i, name, n]) =>
        '<div><span class="metricIcon">' +
        icon(i) +
        '</span><div><span>' +
        name +
        '</span><strong>' +
        n +
        '</strong></div></div>',
    )
    .join('');
  renderMap();
  renderRoster();
  renderEvents();
  if (page === 'list') renderTable();
  if (modal === 'seat') seatInfo(detail);
}

function renderRoster() {
  const roster = confirmed();
  $('total').textContent = roster.length;
  $('preview').innerHTML = roster.length
    ? roster
        .slice(0, 6)
        .map(
          (s, i) =>
            '<button class="person" data-seat="' +
            s.id +
            '"><span class="avatar tint' +
            (i % 4) +
            '">' +
            esc(Array.from(s.name)[0]) +
            '</span><span>' +
            esc(s.name) +
            '<small>' +
            esc(s.login || 'Guest') +
            '</small></span><b>' +
            s.id +
            '</b></button>',
        )
        .join('')
    : '<p class="empty">No confirmed bookings yet.</p>';
  all('.export').forEach((b) => (b.disabled = !roster.length));
}

function renderEvents() {
  $('eventList').innerHTML = data.events
    .map(
      (e) =>
        '<div class="eventRow"><div><strong>' +
        esc(e.title) +
        '</strong><small>' +
        dateText(e.start) +
        '</small></div>' +
        '<div class="usage">' +
        e.booked +
        ' / ' +
        e.total +
        ' seats<progress max="' +
        e.total +
        '" value="' +
        e.booked +
        '"></progress></div>' +
        '<span class="label ' +
        (e.opened ? 'on' : 'off') +
        '">' +
        (e.opened ? 'Open' : 'Paused') +
        '</span>' +
        '<button class="link" data-open="' +
        e.sid +
        '">View seats' +
        icon('chevron-right') +
        '</button></div>',
    )
    .join('');
}
function renderMap() {
  const cols = data.venue.x.length;
  const tracks = [];
  for (let i = 0; i < cols; i++) {
    if (data.venue.aisles.includes(i)) tracks.push('.42fr');
    tracks.push('minmax(0,1fr)');
  }
  $('map').style.gridTemplateColumns = tracks.join(' ');
  $('map').className = 'hall';
  $('map').innerHTML = data.seats
    .map((s) => {
      const text = s.name || statusText[s.status];
      const gap = data.venue.aisles.includes(Number(s.id.slice(1)) - 1) ? '<i></i>' : '';
      return (
        gap +
        '<button id="seat-' +
        s.id +
        '" data-seat="' +
        s.id +
        '" title="' +
        esc(s.id + ' · ' + text) +
        '" class="cell ' +
        s.status +
        '" aria-label="' +
        esc(s.id + ' ' + text) +
        '">' +
        '<span>' +
        s.id +
        '</span></button>'
      );
    })
    .join('');
}
function confirmed() {
  return data.seats.filter((s) => s.status === 'booked');
}
function filtered() {
  const key = $('filter').value.trim().toLowerCase();
  return confirmed().filter((s) =>
    [s.id, s.name, s.login || 'Guest'].some((x) => x.toLowerCase().includes(key)),
  );
}
function renderTable() {
  const rows = filtered();
  $('list').querySelector('.export').disabled = !rows.length;
  $('matches').innerHTML =
    '<table><thead><tr><th>Seat</th><th>Name</th><th>Username</th><th>Price</th></tr></thead><tbody>' +
    rows
      .map(
        (s) =>
          '<tr><td><button class="link" data-seat="' +
          s.id +
          '">' +
          s.id +
          '</button></td><td>' +
          esc(s.name) +
          '</td><td>' +
          esc(s.login || 'Guest') +
          '</td><td>' +
          price(s.price) +
          '</td></tr>',
      )
      .join('') +
    '</tbody></table><p>' +
    rows.length +
    (rows.length === 1 ? ' confirmed seat' : ' confirmed seats') + '</p>';
}
$('filter').oninput = renderTable;
// Prevent spreadsheet formulas and escape CSV quotes.
function csvField(value) {
  const text = String(value).replace(/^\s*[=+@-]/, "'$&");
  return '"' + text.replaceAll('"', '""') + '"';
}
for (const btn of all('.export'))
  btn.onclick = () => {
    const entries = page === 'list' ? filtered() : confirmed();
    const rows = [
      ['Seat', 'Name', 'Username', 'Price'],
      ...entries.map((s) => [s.id, s.name, s.login || 'Guest', s.price]),
    ];
    const csv = rows.map((row) => row.map(csvField).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.download = 'SpaceFlow-' + event.start.replace(':', '') + '.csv';
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

function popup(kind, title, html) {
  modal = kind;
  $('modalTitle').textContent = title;
  $('body').innerHTML = html;
  showError($('issue'), '');
  if (!$('dialog').open) $('dialog').showModal();
}
function closeDialog() {
  modal = '';
  $('dialog').close();
}
$('close').onclick = closeDialog;
$('dialog').onclose = () => {
  modal = '';
};
$('dialog').onclick = (e) => {
  if (e.target === $('dialog')) closeDialog();
};
function seatInfo(id) {
  detail = id;
  const s = data.seats.find((x) => x.id === id);
  if (!s) return closeDialog();
  const fields = [
    ['Booking status', statusText[s.status]],
    ['Venue', data.venue.name],
  ];
  if (s.name) fields.push(['Name', s.name], ['Username', s.login || 'Guest']);
  fields.push(['Price', price(s.price)]);
  popup(
    'seat',
    'Seat ' + id,
    '<dl>' +
      fields.map(([k, x]) => '<div><dt>' + k + '</dt><dd>' + esc(x) + '</dd></div>').join('') +
      '</dl>',
  );
}
$('choose').onclick = () => {
  popup(
    'choose',
    'Switch shows',
    data.events
      .map(
        (e) =>
          '<button class="option" data-open="' +
          e.sid +
          '"><span>' +
          esc(e.title) +
          '<small>' +
          dateText(e.start) +
          (e.opened ? '' : ' · Paused') +
          '</small></span>' +
          icon(e.sid === sid ? 'check' : 'chevron-right') +
          '</button>',
      )
      .join(''),
  );
};
document.addEventListener('click', (e) => {
  const seat = e.target.closest('[data-seat]'),
    link = e.target.closest('[data-open]');
  if (seat) seatInfo(seat.dataset.seat);
  if (link) task(() => selectConcert(Number(link.dataset.open)));
});

async function selectConcert(id) {
  closeDialog();
  sid = id;
  $('filter').value = '';
  try {
    await refresh(true);
    if (data && page === 'events') go('overview');
  } catch (err) {
    sid = data?.sid;
    throw err;
  }
}

async function toggleConcert() {
  const opened = !event.opened;
  await api('toggle', { opened });
  await refresh(true);
  say(opened ? 'Bookings are open.' : 'Bookings paused. Guests can still confirm existing holds before they expire.');
}
$('toggle').onclick = () => task(toggleConcert);

async function createConcert(info) {
  const result = await api('create', info);
  await selectConcert(result.sid);
  if (!data) return;
  if (page !== 'overview') go('overview');
  say('Show created. Bookings are now open.');
}
for (const btn of all('.create'))
  btn.onclick = () => {
    popup(
      'create',
      'Add show',
      '<form id="creation"><label>Show title<input name="title" maxlength="36" required value="' +
        esc(event.title) +
        '"></label>' +
        '<label>Start date and time<input name="start" type="datetime-local" required></label><p>' +
        esc(data.venue.name) +
        ' · ' +
        event.total +
        ' seats<br>' +
        'This show uses the current prices and seat map. Limit of 2 seats per person.' +
        '</p><button class="primary">Create show and open bookings</button></form>',
    );
    $('creation').onsubmit = (e) => {
      e.preventDefault();
      const info = Object.fromEntries(new FormData(e.currentTarget));
      task(() => createConcert(info));
    };
  };
drawArena();
if (auth) refresh(true);
else gate();
setInterval(() => refresh(), 1500);
document.addEventListener('visibilitychange', () => refresh());
