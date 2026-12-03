import { QualityEvent } from '../types';

export interface QualityEventFilters {
  searchQuery: string;
  status: string;
  processArea: string;
  sopId: string;
  severity: string;
  slaStatus: string;
  owner: string;
  employee: string;
  team: string;
  dateFrom: string;
  dateTo: string;
}

export const DEFAULT_EVENT_FILTERS: QualityEventFilters = {
  searchQuery: '',
  status: 'ALL',
  processArea: 'ALL',
  sopId: 'ALL',
  severity: 'ALL',
  slaStatus: 'ALL',
  owner: 'ALL',
  employee: 'ALL',
  team: 'ALL',
  dateFrom: '',
  dateTo: '',
};

/**
 * Resolve a comparable UTC epoch millisecond timestamp for an event's creation date.
 */
export function parseEventTimestamp(ev: Pick<QualityEvent, 'createdAtIso' | 'date'>): number | null {
  const raw = ev.createdAtIso || ev.date;
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

function parseBoundaryMs(dateStr: string, endOfDay: boolean): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  return dt.getTime();
}

/**
 * Apply structured multi-criteria filtering over Quality Events.
 */
export function filterQualityEvents(
  events: QualityEvent[],
  filters: QualityEventFilters,
  formatId: (ev: QualityEvent) => string = (ev) => ev.eventNumber || ev.id
): QualityEvent[] {
  const q = (filters.searchQuery || '').trim().toLowerCase();
  const fromMs = parseBoundaryMs(filters.dateFrom, false);
  const toMs = parseBoundaryMs(filters.dateTo, true);

  return events.filter((ev) => {
    if (q) {
      const searchable = [
        ev.id,
        formatId(ev),
        ev.title,
        ev.description,
        ev.employee,
        ev.owner,
        ev.team,
        ev.processArea,
        ev.errorType,
        ev.sopId,
        ev.rootCause || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(q)) return false;
    }

    if (filters.status !== 'ALL' && ev.status !== filters.status) return false;
    if (filters.processArea !== 'ALL' && ev.processArea !== filters.processArea) return false;
    if (filters.sopId !== 'ALL' && ev.sopId !== filters.sopId) return false;
    if (filters.severity !== 'ALL' && ev.severity !== filters.severity) return false;
    if (filters.slaStatus !== 'ALL' && ev.slaStatus !== filters.slaStatus) return false;
    if (filters.owner !== 'ALL' && ev.owner !== filters.owner) return false;
    if (filters.employee !== 'ALL' && ev.employee !== filters.employee) return false;
    if (filters.team !== 'ALL' && ev.team !== filters.team) return false;

    if (fromMs !== null || toMs !== null) {
      const evMs = parseEventTimestamp(ev);
      if (evMs === null) return false;
      if (fromMs !== null && evMs < fromMs) return false;
      if (toMs !== null && evMs > toMs) return false;
    }

    return true;
  });
}

export function countActiveFilters(filters: QualityEventFilters): number {
  let count = 0;
  if (filters.searchQuery.trim()) count++;
  if (filters.status !== 'ALL') count++;
  if (filters.processArea !== 'ALL') count++;
  if (filters.sopId !== 'ALL') count++;
  if (filters.severity !== 'ALL') count++;
  if (filters.slaStatus !== 'ALL') count++;
  if (filters.owner !== 'ALL') count++;
  if (filters.employee !== 'ALL') count++;
  if (filters.team !== 'ALL') count++;
  if (filters.dateFrom) count++;
  if (filters.dateTo) count++;
  return count;
}
