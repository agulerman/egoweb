import { html, render } from '../lib/html.js';
import { DAY_TYPES, DAY_LABELS, nextDepartureIndex } from '../api/normalize.js';
import { dayTypeFor, istanbulParts, countdown } from '../lib/time.js';
import { titleCase, fold } from '../lib/text.js';

function summary(list, nextIdx, nowMin) {
  if (nextIdx === -1) return html`<p class="tt-summary">Bugün için kalan sefer yok.</p>`;
  const d = list[nextIdx];
  const wait = d.minutes - nowMin;
  const when = wait <= 0 ? 'şimdi' : `${countdown(wait * 60)} sonra`;
  return html`<p class="tt-summary">Sonraki sefer <strong class="tabular">${d.hh}:${d.mm}</strong> <span class="muted">(${when})</span></p>`;
}

function grid(list, isToday) {
  if (!list?.length) return html`<p class="muted">Bu gün için sefer yok.</p>`;
  const nowMin = istanbulParts().minutesOfDay;
  const nextIdx = isToday ? nextDepartureIndex(list, nowMin) : -1;
  return html`${isToday ? summary(list, nextIdx, nowMin) : ''}
    <ul class="tt-times" aria-label="Kalkış saatleri">
      ${list.map((d, idx) => {
        const state = !isToday ? '' : idx === nextIdx ? 'next' : (nextIdx === -1 || idx < nextIdx) ? 'past' : '';
        const cancelled = fold(d.note).includes('iptal');
        return html`<li class="tt-time" data-state="${state}" ${cancelled ? 'data-cancelled' : ''}>
          <span class="tt-clock">${d.hh}:${d.mm}</span>
          ${d.note ? html`<span class="tt-note">${titleCase(d.note)}</span>` : ''}
          ${state === 'next' ? html`<span class="sr-only"> (sonraki sefer)</span>` : ''}${state === 'past' ? html`<span class="sr-only"> (geçti)</span>` : ''}
        </li>`;
      })}
    </ul>`;
}

// The day tab always follows today's date in Ankara. It is worked out here, not
// taken from EGO's line response: that response is cached for hours, so on a
// Monday it could still say "Cumartesi". A page left open across midnight (or an
// app brought back after the weekend) moves to the new day by itself.
export function mountTimetable(el, timetable) {
  const days = DAY_TYPES.filter((d) => timetable[d]?.length);
  if (!days.length) {
    render(el, html`<p class="muted">Bu hat için tarife bilgisi yok.</p>`);
    return;
  }
  const pick = (type) => (days.includes(type) ? type : days[0]);
  let todayType = dayTypeFor();
  let active = pick(todayType);
  let drawnMinute = -1;

  const draw = () => {
    const focused = el.contains(document.activeElement) ? document.activeElement.dataset.day : null;
    drawnMinute = istanbulParts().minutesOfDay;
    render(el, html`
      <div class="segmented" role="tablist" aria-label="Gün">
        ${days.map((d) => html`<button type="button" role="tab" aria-selected="${d === active ? 'true' : 'false'}" data-day="${d}">${DAY_LABELS[d]}${d === todayType ? html`<span class="sr-only"> (bugün)</span>` : ''}</button>`)}
      </div>
      <div class="tt" role="tabpanel">${grid(timetable[active], active === todayType)}</div>`);
    if (focused) el.querySelector(`[data-day="${focused}"]`)?.focus();
  };

  const refresh = () => {
    if (!el.isConnected) { stop(); return; }
    if (document.hidden) return;
    const now = dayTypeFor();
    if (now !== todayType) {
      // A new day: whatever tab was picked before, show today's timetable.
      todayType = now;
      active = pick(now);
      draw();
    } else if (active === todayType && istanbulParts().minutesOfDay !== drawnMinute) {
      draw(); // keep "next departure" and the passed times current
    }
  };
  const timer = setInterval(refresh, 30 * 1000);
  document.addEventListener('visibilitychange', refresh);
  function stop() {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', refresh);
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (b) { active = b.dataset.day; draw(); el.querySelector(`[data-day="${active}"]`)?.focus(); }
  });
  draw();
  el.querySelector('.tt-time[data-state="next"]')?.scrollIntoView?.({ block: 'nearest' });
}
