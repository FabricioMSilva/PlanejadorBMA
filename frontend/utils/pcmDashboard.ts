import type { CalendarioTurnos, MaoDeObra, OrdemTrabalho, PlanejamentoEquipe } from "@/services/api";
import { chaveExecutante, horasExecutante, periodoValido } from "@/utils/laborPlanning";
import { cellText, getWorkType, hasExistingPlanningInfo, isCorrectiveAvailable, planningStatus, normalize } from "@/utils/orderFilters";

export const numberFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
export const formatNumber = (value: number | null) => value === null ? "—" : numberFormat.format(value);
const dateFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
export function localDate(value: string): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const date = `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
    return periodoValido(date, date) ? date : null;
  }
  const brazilianDate = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T].*)?$/);
  if (brazilianDate) {
    const date = `${brazilianDate[3]}-${brazilianDate[2].padStart(2, "0")}-${brazilianDate[1].padStart(2, "0")}`;
    return periodoValido(date, date) ? date : null;
  }
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : null;
}
export function orderInPeriod(order: OrdemTrabalho, start: string, end: string): boolean {
  if (!periodoValido(start, end)) return false;
  const constraintStart = localDate(cellText(order, "sneconstraint"));
  const constraintEnd = localDate(cellText(order, "fnlconstraint"));
  if (constraintStart || constraintEnd) {
    return (!constraintStart || constraintStart <= end)
      && (!constraintEnd || constraintEnd >= start)
      && (!constraintStart || !constraintEnd || constraintStart <= constraintEnd);
  }
  const targetStart = localDate(cellText(order, "targstartdate"));
  const targetEnd = localDate(cellText(order, "targcompdate"));
  const scheduledStart = localDate(cellText(order, "schedstart"));
  const scheduledEnd = localDate(cellText(order, "schedfinish"));
  const overlaps = (from: string | null, to: string | null) =>
    !!from && !!to && from <= to && from <= end && to >= start;
  const inside = (date: string | null) => !!date && date >= start && date <= end;
  return overlaps(targetStart, targetEnd) || overlaps(scheduledStart, scheduledEnd)
    || [targetStart, targetEnd, scheduledStart, scheduledEnd].some(inside);
}
export function numericField(order: OrdemTrabalho, key: string): number | null {
  const raw = cellText(order, key).trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
export function isPreventiveOrder(order: OrdemTrabalho): boolean {
  return ["I", "S"].includes(getWorkType(order)) && /^PM/i.test(cellText(order, "description").trim());
}
function assignmentText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value).trim();
  const nested = value as Record<string, unknown>;
  return String(nested.value ?? nested._value ?? nested.description ?? "").trim();
}

function assignmentStatus(row: Record<string, unknown>): string {
  const nestedColumns = row.colunas && typeof row.colunas === "object"
    ? row.colunas as Record<string, unknown>
    : {};
  return String(
    row.assignment_status ?? row.assignmentStatus ?? row.status_atribuicao
      ?? row.status_da_atribuicao ?? nestedColumns.assignment_status
      ?? nestedColumns.assignmentStatus ?? nestedColumns["status da atribuição"]
      ?? nestedColumns.status_atribuicao ?? "",
  ).trim().toUpperCase();
}

export function hasAssignedLabor(order: OrdemTrabalho): boolean {
  const dados = order.dados && typeof order.dados === "object" ? order.dados as Record<string, unknown> : {};
  const nested = dados.dados_adicionais && typeof dados.dados_adicionais === "object"
    ? dados.dados_adicionais as Record<string, unknown>
    : {};
  const sources: unknown[] = [nested.atribuicoes, dados.atribuicoes, dados.assignments];
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const status = assignmentStatus(row);
      if (["UNASSIGNED", "WAITASGN", "NOT_ASSIGNED", "NOT ASSIGNED"].includes(status)) continue;
      const labor = assignmentText(row.laborcode ?? row.labor_code ?? row.matricula ?? row["mao de obra"] ?? row["mão de obra"]);
      if (labor) return true;
    }
  }
  const wplabor = dados.wplabor;
  if (Array.isArray(wplabor)) {
    for (const item of wplabor) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const status = assignmentStatus(row);
      if (["UNASSIGNED", "WAITASGN", "NOT_ASSIGNED", "NOT ASSIGNED"].includes(status)) continue;
      const labor = assignmentText(row.laborcode ?? row.labor_code ?? row.matricula ?? row["mao de obra"] ?? row["mão de obra"]);
      if (labor) return true;
    }
  }
  return false;
}

export function isAlreadyPlannedOrder(order: OrdemTrabalho): boolean {
  return order.status.trim().toUpperCase() === "PREPARED"
    && !!localDate(cellText(order, "schedstart"))
    && hasAssignedLabor(order);
}

export function isWaitingForPlanningOrder(order: OrdemTrabalho): boolean {
  const status = order.status.trim().toUpperCase();
  if (["WFSCH", "WSCH"].includes(status)) return true;
  if (status !== "PREPARED") return false;
  return !localDate(cellText(order, "schedstart")) || !hasAssignedLabor(order);
}

export function isStartWithinPlanningPeriod(order: OrdemTrabalho, start: string, end: string): boolean {
  if (!periodoValido(start, end)) return false;
  const targetStart = localDate(cellText(order, "targstartdate"));
  const targetFinish = localDate(cellText(order, "targcompdate"));
  const notBefore = localDate(cellText(order, "sneconstraint"));

  const dateInside = (date: string | null) => !!date && date >= start && date <= end;
  const targetInside = dateInside(targetStart) || dateInside(targetFinish);
  if (targetInside) return true;

  return !!notBefore && notBefore >= start && notBefore <= end
    && (!!targetStart || !!targetFinish)
    && (!targetStart || (targetStart >= start && targetStart <= end))
    && (!targetFinish || (targetFinish >= start && targetFinish <= end));
}

export function isFutureStartOrder(order: OrdemTrabalho, periodStart: string | Date = new Date(), periodEnd = ""): boolean {
  if (periodStart instanceof Date) {
    const todayDate = dateFormatter.format(periodStart);
    const start = localDate(cellText(order, "sneconstraint"));
    return !!start && start > todayDate;
  }
  if (!periodoValido(periodStart, periodEnd)) return false;
  const notBefore = localDate(cellText(order, "sneconstraint"));
  const targetStart = localDate(cellText(order, "targstartdate"));
  const targetFinish = localDate(cellText(order, "targcompdate"));
  if (!notBefore) return false;
  if (notBefore > periodEnd) return false;
  return (!!targetStart && targetStart > periodEnd) || (!!targetFinish && targetFinish > periodEnd);
}

export function isOverdueForPlanningPeriod(order: OrdemTrabalho, periodStart: string): boolean {
  if (!periodoValido(periodStart, periodStart)) return false;
  const status = order.status.trim().toUpperCase();
  const deadline = localDate(cellText(order, "fnlconstraint"));
  if (!deadline || deadline >= periodStart) return false;
  if (["WFSCH", "WSCH"].includes(status)) return true;
  if (status === "PREPARED") return !isAlreadyPlannedOrder(order);
  return false;
}

export function isOverdueUnplannedOrder(order: OrdemTrabalho, today = new Date()): boolean {
  const status = order.status.trim().toUpperCase();
  if (!["PREPARED", "WFSCH", "WSCH"].includes(status)) return false;
  if (localDate(cellText(order, "schedstart"))) return false;
  if (hasAssignedLabor(order)) return false;
  const deadline = localDate(cellText(order, "fnlconstraint"));
  if (!deadline) return false;
  const todayDate = dateFormatter.format(today);
  return deadline < todayDate;
}
function orderInPlanningWindow(order: OrdemTrabalho, start: string, end: string): boolean {
  return isCorrectiveAvailable(order) || isAlreadyPlannedOrder(order) || orderInPeriod(order, start, end);
}
function activePlanningOrders(orders: OrdemTrabalho[], period: { inicio: string; fim: string } | null) {
  if (!period || !periodoValido(period.inicio, period.fim)) return [];
  return orders.filter((order) => !["CAN", "CLOSE", "COMP", "HISTEDIT"].includes(order.status.toUpperCase())
    && (isPreventiveOrder(order) || isCorrectiveAvailable(order) || isAlreadyPlannedOrder(order))
    && orderInPlanningWindow(order, period.inicio, period.fim));
}
function laborText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value).trim();
  const nested = value as Record<string, unknown>;
  return String(nested.value ?? nested._value ?? nested.description ?? "").trim();
}
function laborHours(raw: string): number | null {
  if (!raw) return null;
  const clock = raw.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  const hours = clock ? Number(clock[1]) + Number(clock[2]) / 60 + Number(clock[3] ?? 0) / 3600
    : Number(raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw);
  return Number.isFinite(hours) && hours >= 0 ? hours : null;
}
function laborLineComplete(line: unknown): boolean {
  if (!line || typeof line !== "object") return false;
  const row = line as Record<string, unknown>;
  const specialty = laborText(row.especialidade ?? row.craft ?? row.craftid);
  const quantity = laborText(row.quantidade ?? row.quantity);
  return !!specialty && !!quantity;
}
function laborLineHasSpecialty(line: unknown): boolean {
  if (!line || typeof line !== "object") return false;
  const row = line as Record<string, unknown>;
  return !!laborText(row.especialidade ?? row.craft ?? row.craftid ?? row.specialty);
}
export function preparationOrders(
  orders: OrdemTrabalho[], period: { inicio: string; fim: string } | null,
): OrdemTrabalho[] {
  return activePlanningOrders(orders, period).filter((order) => {
    const labor = order.dados.wplabor;
    if (getWorkType(order) === "E" && (!Array.isArray(labor) || !labor.some(laborLineHasSpecialty))) return false;
    if (!Array.isArray(labor)) return true;
    const populated = labor.filter((line) => line && typeof line === "object"
      && Object.values(line as Record<string, unknown>).some((value) => laborText(value)));
    return !populated.length || populated.some((line) => !laborLineComplete(line));
  });
}
export function selectedPreparationOrders(orders: OrdemTrabalho[]): OrdemTrabalho[] {
  return orders.filter((order) => {
    if (["CAN", "CLOSE", "COMP", "HISTEDIT"].includes(order.status.toUpperCase())) return false;
    if (!isPreventiveOrder(order) && !isCorrectiveAvailable(order) && !isAlreadyPlannedOrder(order)) return false;
    const labor = order.dados.wplabor;
    if (!Array.isArray(labor)) return true;
    const populated = labor.filter((line) => line && typeof line === "object"
      && Object.values(line as Record<string, unknown>).some((value) => laborText(value)));
    return !populated.length || populated.some((line) => !laborLineComplete(line));
  });
}
export function specialtyPareto(
  orders: OrdemTrabalho[], mode: "pm" | "corretiva" | "all", period: { inicio: string; fim: string } | null,
  specialtyNames: Map<string, string> = new Map(),
  availableBySpecialty: Map<string, number> = new Map(),
  capacityReady = false,
) {
  const hoursBySpecialty = new Map<string, number>();
  for (const order of activePlanningOrders(orders, period)) {
    if (mode === "pm" && !isPreventiveOrder(order)) continue;
    if (mode === "corretiva" && !isCorrectiveAvailable(order)) continue;
    const labor = order.dados.wplabor;
    if (!Array.isArray(labor)) continue;
    for (const row of labor) {
      if (!row || typeof row !== "object") continue;
      const values = row as Record<string, unknown>;
      const raw = values.especialidade ?? values.craft ?? values.craftid;
      const nested = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
      const specialty = String(nested?.value ?? nested?._value ?? nested?.description ?? raw ?? "").trim();
      const rawHours = laborText(values["horas normais"] ?? values.horas_normais ?? values.laborhrs ?? values.hours);
      const parsedHours = laborHours(rawHours);
      if (specialty && parsedHours !== null) {
        hoursBySpecialty.set(specialty, (hoursBySpecialty.get(specialty) ?? 0) + parsedHours);
      }
    }
  }
  return [...hoursBySpecialty].map(([code, value]) => ({
    label: specialtyNames.get(code) || code,
    value,
    availableHours: capacityReady ? availableBySpecialty.get(code) ?? 0 : null,
  }))
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label, "pt-BR"));
}
export function daysBetween(start: string, end: string): string[] {
  if (!periodoValido(start, end)) return [];
  const days = [];
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= Date.parse(`${end}T00:00:00Z`); time += 86400000) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

export function portfolio(orders: OrdemTrabalho[], types: readonly string[]) {
  const rows = orders.filter((order) => types.includes(getWorkType(order)));
  const estimates = rows.map((order) => numericField(order, "estlabhrs"));
  return {
    rows, count: rows.length,
    hours: estimates.reduce<number>((total, value) => total + (value ?? 0), 0),
    missingHours: estimates.filter((value) => value === null).length,
    assets: new Set(rows.map((order) => cellText(order, "assetnum")).filter(Boolean)).size,
    missingAssets: rows.filter((order) => !cellText(order, "assetnum")).length,
  };
}

export function buildDashboard(
  orders: OrdemTrabalho[], plan: PlanejamentoEquipe | null,
  labor: MaoDeObra | null, calendar: CalendarioTurnos | null,
  period: { inicio: string; fim: string } | null = null,
  requirePeriod = false,
) {
  const openOrders = orders.filter((order) => !["CAN", "CLOSE", "COMP", "HISTEDIT"].includes(order.status.toUpperCase()));
  const periodFilterActive = !!period && periodoValido(period.inicio, period.fim);
  const planningOrders = openOrders.filter((order) => isPreventiveOrder(order)
    || isCorrectiveAvailable(order) || isAlreadyPlannedOrder(order));
  const sectorPending = periodFilterActive ? planningOrders : openOrders;
  const pending = periodFilterActive ? planningOrders.filter((order) => orderInPlanningWindow(order, period.inicio, period.fim))
    : requirePeriod ? [] : openOrders;
  const people = new Map((labor?.profissionais ?? []).map((person) => [chaveExecutante(person), person]));
  const days = plan ? daysBetween(plan.inicio, plan.fim) : [];
  const team = (plan?.executantes ?? []).map((member) => {
    const person = people.get(chaveExecutante(member));
    const craft = person?.especialidades.find((item) => item.codigo === member.funcao);
    const hours = plan && person && craft ? horasExecutante(plan.inicio, plan.fim, member, calendar) : null;
    return { member, person, craft, hours };
  });
  const verified = !labor?.verificacao_nf?.necessaria || labor.verificacao_nf.verificada;
  const validTeam = verified && team.length > 0 && team.every((row) => row.hours !== null);
  const availableHours = validTeam ? team.reduce((total, row) => total + (row.hours?.horas ?? 0), 0) : null;
  const estimates = pending.map((order) => numericField(order, "estlabhrs"));
  const missingHours = estimates.filter((value) => value === null).length;
  const neededHours = estimates.reduce<number>((total, hours) => total + (hours ?? 0), 0);
  const daily = days.map((day) => {
    let capacity = 0;
    let complete = team.length > 0;
    for (const row of team) {
      const result = row.person && row.craft
        ? horasExecutante(day, day, { ...row.member, ajuste_horas: 0 }, calendar) : null;
      if (!result) complete = false;
      capacity += result?.horas ?? 0;
    }
    const scheduled = pending.filter((order) => localDate(cellText(order, "schedstart")) === day);
    return {
      date: day, label: day.slice(8) + "/" + day.slice(5, 7),
      capacity: complete ? capacity : null,
      demand: scheduled.reduce((total, order) => total + (numericField(order, "estlabhrs") ?? 0), 0),
      orders: scheduled.length,
    };
  });
  const disciplines = new Map<string, { name: string; hours: number; people: number }>();
  for (const row of team) {
    if (!row.hours || !row.craft) continue;
    const key = JSON.stringify([row.member.orgid, row.member.funcao]);
    const group = disciplines.get(key) ?? { name: row.craft.descricao || row.member.funcao, hours: 0, people: 0 };
    group.hours += row.hours.horas;
    group.people++;
    disciplines.set(key, group);
  }
  const types = new Map<string, { name: string; count: number; hours: number }>();
  for (const order of pending) {
    const name = getWorkType(order) || "Sem tipo";
    const group = types.get(name) ?? { name, count: 0, hours: 0 };
    group.count++;
    group.hours += numericField(order, "estlabhrs") ?? 0;
    types.set(name, group);
  }
  const dated = pending.flatMap((order) => {
    const start = localDate(cellText(order, "schedstart"));
    const end = localDate(cellText(order, "schedfinish"));
    return start && end && end >= start ? [{ order, start, end }] : [];
  }).sort((a, b) => a.start.localeCompare(b.start));
  const gantt = plan ? dated.filter((row) => row.start <= plan.fim && row.end >= plan.inicio) : [];
  const locations = new Map<string, number>();
  for (const order of pending) {
    const location = cellText(order, "location");
    if (location) locations.set(location, (locations.get(location) ?? 0) + 1);
  }
  const grouping = [...locations].sort((a, b) => b[1] - a[1])[0];
  const averageCapacity = availableHours !== null && days.length ? availableHours / days.length : null;
  const pmCandidates = pending.filter(isPreventiveOrder);
  const availablePm = pmCandidates.filter((order) => !hasExistingPlanningInfo(order));
  const pmAlreadyPlannedExcluded = pmCandidates.filter((order) => ["Planejada", "Parcial"].includes(planningStatus(order))).length;
  return {
    pending, sectorPending, periodFilterActive, team, validTeam, availableHours, neededHours, missingHours, daily,
    disciplines: [...disciplines.values()].sort((a, b) => b.hours - a.hours),
    types: [...types.values()].sort((a, b) => b.count - a.count), gantt, dated: dated.length, grouping,
    backlogDays: averageCapacity && missingHours === 0 ? neededHours / averageCapacity : null,
    availability: labor && labor.total > 0 && validTeam ? team.length / labor.total * 100 : null,
    adjustments: team.reduce((sum, row) => sum + row.member.ajuste_horas, 0),
    pm: portfolio(availablePm, ["I", "S"]),
    pmAllRows: pmCandidates,
    pmExcluded: openOrders.filter((order) => ["I", "S"].includes(getWorkType(order)) && !isPreventiveOrder(order)
      && (!periodFilterActive || orderInPeriod(order, period.inicio, period.fim))).length,
    pmAlreadyPlannedExcluded,
    pmUnverifiedExcluded: pmCandidates.filter((order) => planningStatus(order) === "Não verificada").length,
    corrective: portfolio(pending.filter(isCorrectiveAvailable), ["E"]),
  };
}
export type PcmData = ReturnType<typeof buildDashboard>;

export function specialtyResourceSummary(
  orders: OrdemTrabalho[], period: { inicio: string; fim: string } | null,
  team: PcmData["team"], capacityReady: boolean, names: Map<string, string> = new Map(),
) {
  const groups = new Map<string, {
    code: string; name: string; activities: Set<string>; missing: Set<string>;
    hours: number; knownHours: number; people: Set<string>; availableHours: number;
  }>();
  const groupFor = (code: string, name?: string) => {
    let group = groups.get(code);
    if (!group) {
      group = { code, name: names.get(code) || name || code, activities: new Set(), missing: new Set(),
        hours: 0, knownHours: 0, people: new Set(), availableHours: 0 };
      groups.set(code, group);
    } else if (name && group.name === code) group.name = name;
    return group;
  };
  const uniqueOrders = new Map(activePlanningOrders(orders, period).map(order => [`${order.siteid}:${order.wonum}`, order]));
  for (const [key, order] of uniqueOrders) {
    const rows = order.dados.wplabor;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const values = row as Record<string, unknown>;
      const code = laborText(values.especialidade ?? values.craft ?? values.craftid);
      if (!code) continue;
      const group = groupFor(code);
      group.activities.add(key);
      const hours = laborHours(laborText(values["horas normais"] ?? values.horas_normais ?? values.laborhrs ?? values.hours));
      if (hours === null) group.missing.add(key);
      else { group.hours += hours; group.knownHours += 1; }
    }
  }
  for (const row of team) {
    if (!row.person || !row.craft) continue;
    const group = groupFor(row.member.funcao, row.craft.descricao ?? undefined);
    const person = chaveExecutante(row.member);
    if (group.people.has(person)) continue;
    group.people.add(person);
    group.availableHours += row.hours?.horas ?? 0;
  }
  return [...groups.values()].map(group => ({
    code: group.code, name: group.name, activities: group.activities.size,
    requiredHours: group.knownHours ? group.hours : group.activities.size ? null : 0,
    missingEstimates: group.missing.size,
    availablePeople: capacityReady ? group.people.size : null,
    availableHours: capacityReady ? group.availableHours : null,
  })).sort((left, right) => (right.requiredHours ?? 0) - (left.requiredHours ?? 0)
    || left.name.localeCompare(right.name, "pt-BR"));
}

export type SpecialtyResource = ReturnType<typeof specialtyResourceSummary>[number];
export function specialtyResourceStatus(row: SpecialtyResource) {
  if (row.missingEstimates || row.requiredHours === null) return "partial" as const;
  if (row.availableHours === null) return "unconfirmed" as const;
  return row.availableHours < row.requiredHours ? "deficit" as const : "available" as const;
}
export function filterSpecialtyResources(rows: SpecialtyResource[], query: string,
  status: "all" | ReturnType<typeof specialtyResourceStatus>,
  sort: "requiredHours" | "availableHours" | "activities" | "name", direction: "asc" | "desc",
) {
  const search = normalize(query.trim());
  return rows.filter(row => row.activities > 0 && normalize(`${row.code} ${row.name}`).includes(search)
    && (status === "all" || specialtyResourceStatus(row) === status)).sort((left, right) => {
      if (sort === "name") return (direction === "asc" ? 1 : -1) * left.name.localeCompare(right.name, "pt-BR");
      const first = left[sort], second = right[sort];
      if (first === null || second === null) return first === second ? left.name.localeCompare(right.name, "pt-BR") : first === null ? 1 : -1;
      return (direction === "asc" ? first - second : second - first) || left.name.localeCompare(right.name, "pt-BR");
    });
}
