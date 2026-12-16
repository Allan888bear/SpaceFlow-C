// Select with pick, place a hold with reserve, then confirm in holdDialog.
// The browser previews seats. The server decides whether a hold succeeds.
import { compareChoices, updateComparison } from './preference.js';
import { paint } from './art.js';
import { geometry, groups, ranked } from './seats.js';

const $ = (id) => document.getElementById(id);
const icon = (name, size = 18) =>
  '<svg class="icon" aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '"><use href="/icons.svg#' +
  name +
  '"/></svg>';
document.querySelectorAll('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const money = (n) => 'NT$ ' + Number(n).toLocaleString('en-US');
const dateText = (s) => {
  const day = new Date(s).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
  });
  return day + ' · ' + s.slice(11, 16);
};
const roles = { guest: 'Guest', member: 'Member' };
const diagram = $('grid'),
  dialog = $('dialog');
let state,
  concert,
  venue,
  selected = [],
  eyeId = '',
  count = 1,
  budget = 99999,
  weights = [3, 4, 5];
let auth = sessionStorage.sfToken || '',
  sid = Number(sessionStorage.sfEvent) || 1;
let lastSnapshot = '',
  pending = false,
  busy = false,
  version = 0,
  offset = 0,
  displayedToken = '',
  modal = '',
  toastTimer,
  offline = false;
let expanded = false,
  cameraKey = '',
  modeError = false;
const scene = import('/scene.js').catch(() => null);
const candidates = () => groups(state.seats, count, budget);
const label = (g) => g.map((s) => s.id).join(', ');
// For a pair, try right first, then left if blocked by the aisle or an occupied seat.
function groupFor(id, options = candidates()) {
  const right = options.find((group) => group[0].id === id);
  if (right) return right;
  return options.find((group) => group.some((seat) => seat.id === id));
}
const mine = () => state.orders.filter((o) => o.sid === sid);
const held = () => mine().find((o) => o.expiry);
function quota() {
  let remaining = venue.max;
  for (const order of mine()) remaining -= order.seats.length;
  return remaining;
}
const now = () => Date.now() / 1000 + offset;
const timeLeft = (end) => {
  const n = Math.max(0, Math.ceil(end - now()));
  return [Math.floor(n / 60), n % 60].map((i) => String(i).padStart(2, '0')).join(':');
};
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3600);
}
function notice(text = '') {
  $('message').hidden = !text;
  $('message').textContent = text;
}
function popup(type, title, html) {
  if (expanded) enlarge();
  modal = type;
  $('dialogBody').innerHTML =
    '<div class="modalTitle"><h2 id="dialogTitle">' +
    esc(title) +
    '</h2><button class="plain" aria-label="Close" id="dismiss">' +
    icon('x', 21) +
    '</button></div>' +
    html;
  $('dismiss').onclick = close;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function close() {
  modal = '';
  displayedToken = '';
  dialog.close();
}
dialog.oncancel = (e) => {
  e.preventDefault();
  if (!busy) close();
};
dialog.onclick = (e) => {
  if (e.target === dialog && !busy) close();
};
function error(msg) {
  if (!dialog.open) {
    toast(msg);
    return;
  }
  let x = $('error');
  if (!x) {
    x = document.createElement('p');
    x.id = 'error';
    x.role = 'alert';
    $('dialogBody').append(x);
  }
  x.textContent = msg;
}
// Send the action, show ID, and session token with each request.
async function api(action, more = {}) {
  const ctrl = new AbortController(),
    timer = setTimeout(() => ctrl.abort(), 9500);
  try {
    const r = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session': auth },
      body: JSON.stringify({ action, sid, ...more }),
      signal: ctrl.signal,
    });
    const b = await r.json();
    if (!r.ok) {
      const e = new Error(b.error || 'Service temporarily unavailable.');
      e.status = r.status;
      throw e;
    }
    return b;
  } catch (e) {
    if (!e.status) throw new Error('Connection lost. Check that the local server is running.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
// Block repeated clicks and invalidate earlier requests.
async function operate(fn) {
  if (busy) return;
  busy = true;
  version++;
  document.body.classList.add('busy');
  try {
    await fn();
  } catch (e) {
    error(e.message);
  } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}
function setAuth(value) {
  auth = value;
  sessionStorage.sfToken = value;
  lastSnapshot = '';
  selected = [];
  eyeId = '';
  notice();
}
// Ignore stale polling responses so they cannot overwrite a newer view.
async function refresh(force = false) {
  if (!force && (pending || busy || document.hidden)) return;
  const seq = ++version;
  pending = true;
  try {
    if (!auth) setAuth((await api('guest')).token);
    const data = await api('state');
    if (seq !== version) return;
    offset = data.now - Date.now() / 1000;
    const key = JSON.stringify({ ...data, now: 0 });
    state = data;
    offline = false;
    $('live').className = 'online';
    $('live').textContent = 'Live';
    if (key !== lastSnapshot || force) {
      const switched = !lastSnapshot;
      lastSnapshot = key;
      render(switched);
    }
  } catch (e) {
    if (seq !== version) return;
    if (e.status === 401) {
      close();
      setAuth('');
      return refresh(true);
    }
    if (e.status === 404 && sid !== 1) {
      sid = 1;
      sessionStorage.sfEvent = '1';
      lastSnapshot = '';
      return refresh(true);
    }
    offline = true;
    $('live').className = 'offline';
    $('live').textContent = 'Reconnecting';
    if (!state) notice(e.message + ' We’ll reconnect automatically.');
    if (force && state) throw e;
  } finally {
    pending = false;
  }
}
function render(switched) {
  concert = state.events.find((e) => e.sid === sid);
  venue = state.venues[concert.venue];
  if (switched) {
    count = 1;
    budget = 99999;
    weights = [3, 4, 5];
    notice();
    $('title').textContent = concert.title;
    $('date').textContent = dateText(concert.start);
    $('venueName').textContent = venue.name;
    $('stage').querySelector('span').textContent = venue.label;
    paint($('cover'));
    $('userName').textContent = state.user.name;
    $('avatar').textContent = Array.from(state.user.name)[0];
    buildMap();
  }
  $('badge').hidden = !state.orders.length;
  $('badge').textContent = state.orders.length;
  const remaining = quota();
  if (remaining > 0) count = Math.min(count, remaining);
  updateSelection(switched, remaining);
  if (!concert.opened) notice('Bookings paused. You can still confirm seats before your hold expires.');
  else if ($('message').textContent.startsWith('Bookings paused')) notice();
  draw();
  if (modal === 'hold' && !state.orders.some((o) => o.token === displayedToken && o.expiry)) {
    close();
    toast('Your hold ended. The seat map has been updated.');
  }
  if (modal === 'orders') orderList();
}
// Restore active holds first. Show existing bookings when the limit is reached.
function updateSelection(switched, remaining) {
  const order = held() || (remaining === 0 ? mine()[0] : null);
  const preferred = 'D6';
  if (order) {
    selected = state.seats.filter((seat) => order.seats.includes(seat.id));
  } else {
    const old = selected;
    const options = candidates();
    let next;
    if (old.length) {
      next = options.find((group) => label(group) === label(old));
    } else {
      next = groupFor(preferred, options);
    }
    if (!next) {
      next = ranked(options, venue, weights)[0] || [];
      if (!switched && old[0]?.status === 'free') {
        notice(
          next.length
            ? 'Your selection is unavailable. Now previewing ' + label(next) + '. Check your new selection.'
            : 'No seats match your preferences.',
        );
      }
    }
    selected = next;
  }
  if (!selected.some((seat) => seat.id === eyeId)) eyeId = selected[0]?.id || preferred;
}

function buildMap() {
  const cols = venue.x.length;
  diagram.innerHTML = '';
  diagram.style.setProperty('--cols', cols);
  const tracks = ['minmax(13px,.55fr)'];
  for (let i = 0; i < cols; i++) {
    if (venue.aisles.includes(i)) tracks.push('0.55fr');
    tracks.push('minmax(0,1fr)');
  }
  tracks.push('minmax(13px,.55fr)');
  diagram.style.gridTemplateColumns = tracks.join(' ');
  for (const s of state.seats) {
    const id = s.id,
      num = +id.slice(1),
      r = id[0];
    if (num === 1) diagram.insertAdjacentHTML('beforeend', '<span class="row">' + r + '</span>');
    if (venue.aisles.includes(num - 1)) diagram.insertAdjacentHTML('beforeend', '<span></span>');
    const b = document.createElement('button');
    b.id = 'seat-' + id;
    b.dataset.seat = id;
    b.className = 'seat';
    b.textContent = num;
    b.onclick = () => pick(id);
    diagram.append(b);
    if (num === cols) diagram.insertAdjacentHTML('beforeend', '<span class="row">' + r + '</span>');
  }
  const legends = [...new Set(state.seats.map((s) => s.price))].map((n) => [
    'p' + n,
    '$' + n.toLocaleString('en-US'),
  ]);
  legends.push(['chosen', 'Selected'], ['held', 'Held'], ['booked', 'Booked']);
  $('legend').innerHTML = legends
    .map(([cls, t]) => '<span><b class="' + cls + '"></b>' + t + '</span>')
    .join('');
}
function seatStatus(seat) {
  if (seat.mine) return seat.status === 'held' ? 'Your hold' : 'My bookings';
  const names = { free: 'Available', held: 'Held', booked: 'Booked' };
  return names[seat.status];
}

function draw() {
  const chosen = selected.map((s) => s.id);
  $('count').textContent = count + (count === 1 ? ' seat' : ' seats');
  $('minus').disabled = count === 1 || !!held();
  $('plus').disabled = count >= Math.min(venue.max, quota()) || !!held();
  $('recommend').disabled = !!held() || !quota() || !concert.opened;
  for (const s of state.seats) {
    const b = $('seat-' + s.id);
    const active = chosen.includes(s.id);
    const desc = seatStatus(s);
    b.className =
      'seat p' +
      s.price +
      ' ' +
      s.status +
      (active ? ' chosen' : '') +
      (s.mine ? ' mine' : '') +
      (s.price > budget ? ' over' : '');
    b.setAttribute('aria-pressed', active);
    b.title = s.id + ' · ' + desc + (s.price ? ' · ' + money(s.price) : '');
    b.setAttribute('aria-label', b.title);
    b.disabled = !s.mine && s.status !== 'free';
    b.textContent = s.id.slice(1);
  }
  $('hint').textContent =
    'Limit of 2 seats per person per show. Pairs stay together. Seats left · ' +
    state.seats.filter((s) => s.status === 'free').length;
  preview();
  summary();
}
async function preview() {
  const key = concert.venue + eyeId;
  $('viewLabel').textContent = eyeId + ' · ' + venue.label + ' view';
  $('camera').setAttribute('aria-label', '3D view from ' + eyeId + ' toward the ' + venue.label.toLowerCase());
  if (cameraKey === key) return;
  cameraKey = key;
  try {
    const lib = await scene;
    if (key !== cameraKey) return;
    if (!lib || modeError) throw new Error();
    lib.render($('camera'), concert.venue, venue, geometry(eyeId, venue).eye);
    $('camera').dataset.seat = eyeId;
  } catch {
    modeError = true;
    $('cameraNote').hidden = false;
    $('cameraNote').textContent = '3D preview unavailable. You can still use the seat map.';
    $('expand').hidden = true;
  }
}
// Previewing a seat does not prevent anyone else from selecting it.
function pick(id) {
  if (!state) return;
  const seat = state.seats.find((s) => s.id === id);
  if (seat.mine) {
    if (seat.status === 'held') holdDialog(held());
    else orderList();
    return;
  }
  if (held()) {
    holdDialog(held());
    return;
  }
  if (quota() === 0) {
    orderList();
    return;
  }
  if (!concert.opened) {
    toast('Bookings paused.');
    return;
  }
  if (seat.status !== 'free') return;
  if (seat.price > budget) {
    notice('This seat exceeds your budget. Adjust your limit in Find seats.');
    return;
  }
  const g = groupFor(id);
  if (!g) {
    notice('No adjacent seats here. Try another spot or choose one ticket.');
    return;
  }
  selected = g;
  eyeId = id;
  notice();
  draw();
}
function adjust(n) {
  const old = count;
  count = n;
  const g = groupFor(eyeId) || ranked(candidates(), venue, weights)[0];
  if (!g) {
    count = old;
    notice('No adjacent seats fit your budget.');
    return;
  }
  selected = g;
  eyeId = g[0].id;
  notice();
  draw();
}
function summary() {
  const box = $('summary');
  $('dock').hidden = true;
  if (!selected.length) {
    box.innerHTML =
      '<h2>No matching seats</h2><p>Adjust your preferences or try another show.</p><button class="primary" id="again">Choose a show</button>';
    $('again').onclick = chooseDate;
    return;
  }
  const m = geometry(eyeId, venue);
  const price = selected.reduce((n, s) => n + s.price, 0);
  const h = held(),
    booked = selected[0].mine && !h;
  const seatTitle = selected.length === 1 ? 'Seat ' + eyeId : label(selected);
  let tag = { 3800: 'Premium', 3200: 'Zone A', 2400: 'Zone B' }[price];
  if (h) tag = 'Held';
  else if (booked) tag = 'Booked';
  let more = '<span class="tag">' + tag + '</span>';
  if (selected.length > 1) {
    more =
      '<button id="otherEye" class="chip">' +
      icon('eye', 15) +
      ' ' +
      eyeId +
      '  view ' +
      icon('refresh-cw', 13) +
      '</button>';
  }

  // Both layouts share the same action.
  let cta = (selected.length === 1 ? 'Hold seat ' : 'Hold seats ') + icon('arrow-right', 19);
  let onClick = reserve;
  if (h) {
    cta = 'Continue ' + timer(h);
    onClick = () => holdDialog(h);
  } else if (booked) {
    cta = 'View bookings';
    onClick = orderList;
  } else if (!concert.opened) {
    cta = 'Bookings paused';
  }
  box.innerHTML =
    '<div class="detailTitle"><h2>' +
    seatTitle +
    '</h2>' +
    more +
    '</div>' +
    '<div class="facts"><span>' +
    icon('ruler', 17) +
    'Distance to stage' +
    ' <b>' +
    m.distance.toFixed(1) +
    ' m</b></span><span>' +
    icon('radius', 17) +
    'Angle <b>' +
    m.angle.toFixed(1) +
    '°</b></span></div>' +
    '<div class="total"><span>' +
    ('Total · ' + selected.length + (selected.length === 1 ? ' ticket' : ' tickets')) +
    '</span><strong>' +
    (price ? money(price) : 'Free') +
    '</strong></div>' +
    '<button id="reserve" class="primary">' +
    cta +
    '</button>';
  if ($('otherEye'))
    $('otherEye').onclick = () => {
      eyeId = selected.find((s) => s.id !== eyeId).id;
      summary();
      preview();
    };
  $('reserve').disabled = !h && !booked && !concert.opened;
  $('reserve').onclick = onClick;
  $('mobileTitle').textContent = seatTitle;
  $('mobileTotal').textContent = price ? money(price) : 'Free';
  $('mobileReserve').innerHTML = cta;
  $('mobileReserve').disabled = $('reserve').disabled;
  $('mobileReserve').onclick = () => $('reserve').click();
  $('dock').hidden = false;
}
function timer(o) {
  return '<span class="timer" data-end="' + o.expiry + '">' + timeLeft(o.expiry) + '</span>';
}

function switchTo(id) {
  if (!state || busy) return;
  close();
  if (sid === id) return;
  const old = sid;
  operate(async () => {
    sid = id;
    lastSnapshot = '';
    selected = [];
    eyeId = '';
    try {
      await refresh(true);
      sessionStorage.sfEvent = String(sid);
    } catch (e) {
      sid = old;
      lastSnapshot = '';
      throw e;
    }
  });
}
function chooseDate() {
  const options = state.events;
  popup(
    'dates',
    'Choose a show',
    options
      .map(
        (e) =>
          '<button class="item" data-sid="' +
          e.sid +
          '"><span><b>' +
          esc(e.title) +
          '</b><small>' +
          dateText(e.start) +
          (e.opened ? '' : ' · Paused') +
          '</small></span>' +
          icon(sid === e.sid ? 'check' : 'chevron-right') +
          '</button>',
      )
      .join(''),
  );
  document.querySelectorAll('[data-sid]').forEach((b) => (b.onclick = () => switchTo(+b.dataset.sid)));
}
let advanced = false,
  ratios = [1, 1, 1],
  sliders = [3, 4, 5];
function preferences() {
  let compare = advanced,
    inputs = sliders;
  const priceOpts = [99999, 3800, 3200, 2400]
    .map(
      (n) =>
        '<option value="' +
        n +
        '" ' +
        (budget === n ? 'selected' : '') +
        '>' +
        (n === 99999 ? 'No limit' : money(n)) +
        '</option>',
    )
    .join('');
  const controls = ['Lower price', 'Closer seats', 'Center view']
    .map(
      (name, i) =>
        '<label class="slider">' +
        name +
        '<input aria-label="' +
        name +
        '" type="range" id="w' +
        i +
        '" min="0" max="10" value="' +
        inputs[i] +
        '"><output>' +
        inputs[i] +
        '</output></label>',
    )
    .join('');
  popup(
    'recommend',
    'Find seats',
    '<label>Max price per ticket<select id="budget">' +
      priceOpts +
      '</select></label>' +
      compareChoices(ratios) +
      '<div id="sliders"><p>Higher values give that preference more weight.</p>' +
      controls +
      '</div>' +
      '<div class="suggestion" id="suggestion"></div><button class="primary" id="adopt">Apply and preview</button>',
  );
  let g, w, limit;
  function compute() {
    if (compare) {
      const result = updateComparison(dialog);
      if (!result.valid) {
        $('suggestion').textContent = 'Your choices conflict. Adjust the comparisons until CR is below 0.10.';
        $('adopt').disabled = true;
        g = null;
        return;
      }
      w = result.weights;
    } else
      w = inputs.map((_, i) => {
        const s = $('w' + i);
        if (!s) return 0;
        s.nextElementSibling.value = s.value;
        return +s.value;
      });
    limit = +$('budget').value;
    g = w.some(Boolean) && ranked(groups(state.seats, count, limit), venue, w)[0];
    $('suggestion').textContent = g
      ? 'Best match ' +
        label(g) +
        (' · Total ' + money(g[0].price * count)) +
        ' ' +
        geometry(g[0].id, venue).distance.toFixed(1) +
        ' m'
      : w.some(Boolean)
        ? 'No matching seats.'
        : 'Give at least one preference a positive weight.';
    $('adopt').disabled = !g;
  }
  function setMode(usePairs) {
    compare = usePairs;
    $('matrix').hidden = !compare;
    $('sliders').hidden = compare;
    $('simple').setAttribute('aria-pressed', !compare);
    $('compare').setAttribute('aria-pressed', compare);
    compute();
  }
  $('simple').onclick = () => setMode(false);
  $('compare').onclick = () => setMode(true);
  setMode(compare);

  document.querySelectorAll('#dialog input,#dialog select').forEach((el) => (el.oninput = compute));
  $('adopt').onclick = () => {
    const previous = g && label(g);
    compute();
    if (!g || previous !== label(g)) {
      error('Availability changed. Review the latest suggestion.');
      return;
    }
    advanced = compare;
    if (compare) ratios = updateComparison(dialog).values;
    else sliders = w.slice();
    weights = w;
    budget = limit;
    selected = g;
    eyeId = g[0].id;
    close();
    notice(
      'Preferences saved' + (limit < 99999 ? ', up to ' + money(limit) + ' per ticket' : '') + '. You can still select other seats.',
    );
    draw();
  };
}
// Step 1. Request a hold. An alternative seat requires a new request.
function reserve() {
  if (offline) {
    toast('Connection lost. Reconnecting…');
    return;
  }
  const expected = label(selected);
  operate(async () => {
    const res = await api('hold', { seat: selected[0].id, count: selected.length, budget });
    await refresh(true);
    if (res.result === 'HELD') {
      const order = state.orders.find((o) => o.token === res.value);
      if (order) holdDialog(order);
      else toast('Hold updated. See My bookings for details.');
    } else if (res.result === 'ALTERNATIVE') {
      const g = groupFor(res.value);
      if (g) {
        selected = g;
        eyeId = g[0].id;
        draw();
      }
      notice(
        expected + ' is unavailable. ' + (g ? 'Try ' + label(g) + ' and place a new hold.' : 'Choose another seat.'),
      );
    } else
      toast(
        {
          LIMIT: 'You’ve reached the seat limit for this show.',
          CLOSED: 'Bookings paused for this show.',
          NONE: 'No seats match your preferences.',
        }[res.result] || 'Choose another seat.',
      );
  });
}
function ticket(o) {
  const e = state.events.find((x) => x.sid === o.sid);
  return (
    '<div class="ticket"><small>' +
    esc(state.venues[e.venue].name) +
    ' · ' +
    dateText(e.start) +
    '</small><h3>' +
    esc(e.title) +
    '</h3><div class="spread"><b>' +
    o.seats.join(', ') +
    '</b><b>' +
    (o.price ? money(o.price) : 'Free') +
    '</b></div></div>'
  );
}
// Step 2. Confirm with the original show ID and the hold token from the server.
function holdDialog(o) {
  if (!o) return;
  displayedToken = o.token;
  popup(
    'hold',
    'Confirm booking',
    '<div class="countdown">' +
      icon('timer') +
      'Time left ' +
      timer(o) +
      '</div>' +
      ticket(o) +
      '<p>Seats are released when the timer ends. ' +
      'This demo won’t charge you. ' +
      (state.user.role === 'guest' ? 'Guest bookings are only visible in this tab.' : '') +
      '</p>' +
      '<div class="btnRow"><button id="release" class="outline">Release hold</button><button id="confirm" class="primary">Confirm booking</button></div>',
  );
  $('release').onclick = () => cancelOrder(o);
  $('confirm').onclick = () =>
    operate(async () => {
      const res = await api('confirm', { sid: o.sid, token: o.token });
      close();
      await refresh(true);
      if (res.result !== 'CONFIRMED') {
        toast('Your hold expired. Select seats again.');
        return;
      }
      popup(
        'done',
        'Booking confirmed',
        '<div class="success">' +
          icon('circle-check', 21) +
          ' Confirmed ' +
          o.seats.length +
          (o.seats.length === 1 ? ' seat</div>' : ' seats</div>') +
          ticket(o) +
          '<div class="btnRow"><button id="allOrders" class="outline">My bookings</button><button class="primary" id="done">Done</button></div>',
      );
      $('allOrders').onclick = orderList;
      $('done').onclick = close;
    });
}
// Canceling a hold or a booking releases all its seats.
function cancelOrder(o) {
  operate(async () => {
    const res = await api('cancel', { token: o.token, sid: o.sid });
    close();
    selected = [];
    await refresh(true);
    toast(res.result === 'CANCELLED' ? 'Released ' + o.seats.join(', ') + '.' : 'This booking is no longer active.');
  });
}
function orderList() {
  const orders = state.orders;
  popup(
    'orders',
    'My bookings',
    (!orders.length
      ? '<div class="empty">' + icon('ticket', 38) + '<p>You have no bookings or holds.</p></div>'
      : '') +
      orders
        .map(
          (o, i) =>
            '<div class="order">' +
            ticket(o) +
            '<div class="spread"><span class="tag">' +
            (o.expiry ? 'Held ' + timer(o) : 'Confirmed') +
            '</span><button class="link" data-order="' +
            i +
            '">' +
            (o.expiry ? 'Continue' : 'Cancel booking') +
            '</button></div></div>',
        )
        .join('') +
      (state.user.role === 'guest'
        ? '<p>Guest bookings are only visible in this tab. Sign in before booking to access new bookings from other tabs.</p>'
        : ''),
  );
  document.querySelectorAll('[data-order]').forEach(
    (b) =>
      (b.onclick = () => {
        const o = orders[+b.dataset.order];
        if (o.expiry) return holdDialog(o);
        popup(
          'cancel',
          'Cancel this booking?',
          ticket(o) +
            '<p>All seats in this booking will be released immediately.</p><div class="btnRow"><button id="back" class="outline">Go back</button><button id="remove" class="danger">Yes, cancel</button></div>',
        );
        $('back').onclick = orderList;
        $('remove').onclick = () => cancelOrder(o);
      }),
  );
}
function account() {
  const u = state.user;
  if (u.role === 'guest') return login();
  popup(
    'account',
    'My account',
    '<h3>' +
      esc(u.name) +
      '</h3><p>' +
      roles[u.role] +
      ' · ' +
      esc(u.login) +
      '</p><button class="item" id="myOrder">' +
      icon('ticket') +
      'My bookings' +
      icon('chevron-right') +
      '</button><button class="item" id="logout">' +
      icon('log-out') +
      'Sign out' +
      icon('chevron-right') +
      '</button>',
  );
  $('myOrder').onclick = orderList;
  $('logout').onclick = () =>
    operate(async () => {
      await api('logout');
      close();
      setAuth(sessionStorage.sfGuest || '');
      await refresh(true);
      toast('Signed out.');
    });
}
function login(register = false) {
  popup(
    'account',
    register ? 'Create an account' : 'Sign in to SpaceFlow',
    '<form id="loginForm">' +
      (register
        ? '<label>Name<input required name="name" maxlength="20" autocomplete="name"></label>'
        : '') +
      '<label>Username<input id="login" name="login" required autocomplete="username" minlength="3" maxlength="32" placeholder="Enter your username"></label>' +
      '<label>Password<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="' +
      (register ? 'new' : 'current') +
      '-password" placeholder="At least 8 characters"></label>' +
      '<button class="primary">' +
      (register ? 'Create account' : 'Sign in') +
      '</button></form>' +
      '<button class="link wide" id="swap">' +
      (register ? 'Already registered? Sign in' : 'Create an account') +
      '</button>' +
      (register
        ? '<p>Sign up to manage your concert bookings across tabs.</p>'
        : '<a class="admin-link" href="/admin" target="_blank" rel="noopener">Organizer portal ↗</a>'),
  );
  $('swap').onclick = () => login(!register);
  $('loginForm').onsubmit = (e) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    operate(async () => {
      const r = await api(register ? 'register' : 'login', form);
      if (state.user.role === 'guest') sessionStorage.sfGuest = auth;
      setAuth(r.token);
      close();
      await refresh(true);
      toast('Welcome, ' + state.user.name + '.');
    });
  };
}
function enlarge() {
  expanded = !expanded;
  $('viewer').classList.toggle('full', expanded);
  $('look').hidden = !expanded;
  $('expand').innerHTML = icon(expanded ? 'x' : 'maximize-2', 19);
  $('expand').setAttribute('aria-label', expanded ? 'Exit expanded view' : 'Expand view');
  document.body.classList.toggle('isFull', expanded);
  for (const el of document.querySelectorAll('header,.plan,.banner,.summary,footer'))
    el.inert = expanded;
  if (!expanded) {
    eyeId = selected[0]?.id || eyeId;
    preview();
    summary();
  }
  $('expand').focus();
}
function browse(dir) {
  const i = state.seats.findIndex((s) => s.id === eyeId),
    n = state.seats.length;
  eyeId = state.seats[(i + dir + n) % n].id;
  preview();
}
$('orders').onclick = () => state && orderList();
$('profile').onclick = () => state && account();
$('plus').onclick = () => state && adjust(2);
$('minus').onclick = () => state && adjust(1);
$('chooseDate').onclick = () => state && chooseDate();
$('recommend').onclick = () => state && preferences();
$('expand').onclick = () => state && enlarge();
$('prev').onclick = () => browse(-1);
$('next').onclick = () => browse(1);
document.addEventListener('keydown', (e) => {
  if (!expanded) return;
  if (e.key === 'Escape') enlarge();
  if (e.key === 'ArrowLeft') browse(-1);
  if (e.key === 'ArrowRight') browse(1);
});
setInterval(() => {
  for (const x of document.querySelectorAll('[data-end]')) x.textContent = timeLeft(+x.dataset.end);
}, 250);
setInterval(() => refresh(), 1400);
document.addEventListener('visibilitychange', () => refresh());
refresh();
