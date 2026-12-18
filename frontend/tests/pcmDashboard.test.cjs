const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const cache = new Map();
function load(name) {
  const file = path.join(__dirname, "..", "utils", `${name}.ts`);
  if (cache.has(file)) return cache.get(file);
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  new Function("require", "module", "exports", js)((request) => {
    if (request.startsWith("@/utils/")) return load(request.split("/").pop());
    throw Error(`Unexpected runtime dependency: ${request}`);
  }, m, m.exports);
  cache.set(file, m.exports);
  return m.exports;
}
const { buildDashboard, daysBetween, hasAssignedLabor, isAlreadyPlannedOrder, isFutureStartOrder, isStartWithinPlanningPeriod, isWaitingForPlanningOrder, isOverdueForPlanningPeriod, isOverdueUnplannedOrder, localDate, numericField, orderInPeriod, preparationOrders, selectedPreparationOrders, specialtyPareto, portfolio } = load("pcmDashboard");
const { cellText, hasExistingPlanningInfo, isSelectionStatusAllowed } = load("orderFilters");
const { filterSpecialtyResources, specialtyResourceStatus } = load("pcmDashboard");
function order(wonum, dados = {}, status = "PREPARED") {
  return { wonum, siteid: "RES", status, maintenanceshop: "RES-TC-NF", sincronizado_em: "2026-10-22T19:00:00Z", dados: { lead: "", ...dados } };
}
test("selection accepts only WFSCH, WSCH and PREPARED statuses", () => {
  for (const status of ["WFSCH", "WSCH", "PREPARED", "prepared", " wfsch "]) {
    assert.equal(isSelectionStatusAllowed(order(status, {}, status)), true);
  }
  for (const status of ["INPRG", "COMP", "CLOSE", "CAN", "HISTEDIT", "APPR"]) {
    assert.equal(isSelectionStatusAllowed(order(status, {}, status)), false);
  }
});
const member = { orgid: "BR", matricula: "TEST", funcao: "180", jornada: "adm", inicio_ciclo: null, ajuste_horas: 0 };
const plan = { setores: ["RES-TC-NF"], inicio: "2026-11-02", fim: "2026-11-06", executantes: [member] };
const labor = { total: 4, profissionais: [{ orgid: "BR", matricula: "TEST", especialidades: [{ codigo: "180", descricao: "Mecanico" }] }] };

test("specialty table search, status and sorting preserve real data and hide zero activities", () => {
  const rows = [
    { code: "300", name: "Eletromecânico", activities: 54, requiredHours: 133.4, availableHours: 240, availablePeople: 6, missingEstimates: 0 },
    { code: "800", name: "Metrologia", activities: 12, requiredHours: 24, availableHours: 0, availablePeople: 0, missingEstimates: 0 },
    { code: "180", name: "Mecânico", activities: 7, requiredHours: null, availableHours: 120, availablePeople: 3, missingEstimates: 1 },
    { code: "710", name: "Operador de caldeira", activities: 0, requiredHours: 0, availableHours: 40, availablePeople: 1, missingEstimates: 0 },
  ];
  assert.equal(specialtyResourceStatus(rows[0]), "available");
  assert.equal(specialtyResourceStatus(rows[1]), "deficit");
  assert.equal(specialtyResourceStatus(rows[2]), "partial");
  assert.deepEqual(filterSpecialtyResources(rows, "eletromecanico", "all", "requiredHours", "desc").map(row => row.code), ["300"]);
  assert.deepEqual(filterSpecialtyResources(rows, "", "deficit", "requiredHours", "desc").map(row => row.code), ["800"]);
  assert.deepEqual(filterSpecialtyResources(rows, "", "all", "requiredHours", "asc").map(row => row.code), ["800", "300", "180"]);
  assert.equal(rows[0].requiredHours, 133.4);
  assert.equal(rows.length, 4);
});

test("SQL planning status wins and legacy orders remain unverified", () => {
  const legacy = order("LEGACY");
  delete legacy.dados.lead;
  assert.equal(cellText(legacy, "planning_status"), "Não verificada");
  assert.equal(hasExistingPlanningInfo(legacy), false);

  const freshlyCollected = order("FRESH", { lead: "B114376", schedstart: "2026-11-03T08:00:00-03:00" });
  assert.equal(cellText(freshlyCollected, "planning_status"), "Parcial");
  assert.equal(hasExistingPlanningInfo(freshlyCollected), true);

  assert.equal(cellText({ ...freshlyCollected, planning_status: "Parcial" }, "planning_status"), "Parcial");
});

test("planned, waiting and overdue OT rules use real assignments", () => {
  const assignment = [{ laborcode: "B115564", inicio: "01/12/2026 08:00", assignment_status: "ASSIGNED" }];
  const planned = order("RES6813272", { worktype: "I", description: "PM inspeção", schedstart: "2026-12-01", atribuicoes: assignment, lead: "B115564" });
  assert.equal(hasAssignedLabor(planned), true);
  assert.equal(isAlreadyPlannedOrder(planned), true);

  assert.equal(isAlreadyPlannedOrder({ ...planned, dados: { ...planned.dados, atribuicoes: [], lead: "B115564" } }), false);

  const waitingPrepared = order("RES6851192", { worktype: "I", description: "PM inspeção", schedstart: "", atribuicoes: [{ laborcode: "", inicio: "", assignment_status: "WAITASGN" }] }, "PREPARED");
  assert.equal(isWaitingForPlanningOrder(waitingPrepared), true);
  assert.equal(isAlreadyPlannedOrder(waitingPrepared), false);

  assert.equal(isWaitingForPlanningOrder(order("WFSCH-1", { schedstart: "2026-12-01", atribuicoes: assignment }, "WFSCH")), true);
  assert.equal(isWaitingForPlanningOrder(order("WSCH-1", { schedstart: "2026-12-01", atribuicoes: assignment }, "WSCH")), true);

  const overdue = order("RES-OVERDUE", { worktype: "I", description: "PM inspeção", schedstart: "", fnlconstraint: "01/12/2026 01:00", atribuicoes: [] }, "PREPARED");
  assert.equal(isOverdueUnplannedOrder(overdue, new Date("2026-12-18T12:00:00-03:00")), true);
  assert.equal(isWaitingForPlanningOrder(overdue), true);

  const plannedOverdue = order("RES-NOT-LATE", { worktype: "I", description: "PM inspeção", schedstart: "2026-12-01", fnlconstraint: "01/12/2026 01:00", atribuicoes: assignment }, "PREPARED");
  assert.equal(isOverdueUnplannedOrder(plannedOverdue, new Date("2026-12-18T12:00:00-03:00")), false);
  assert.equal(isAlreadyPlannedOrder(plannedOverdue), true);

  const duplicateAssignments = order("RES-DUP", { worktype: "I", description: "PM inspeção", atribuicoes: [assignment[0], { ...assignment[0], inicio: "02/12/2026 08:00" }] }, "PREPARED");
  assert.equal(hasAssignedLabor(duplicateAssignments), true);
});

test("already-planned type E remains selectable outside the planning window", () => {
  const plannedCorrective = order("E-PLANNED", {
    worktype: "E", schedstart: "2026-12-18", lead: "B123456",
    atribuicoes: [{ laborcode: "B123456", inicio: "18/12/2026 08:00", assignment_status: "ASSIGNED" }],
  });
  const range = { inicio: "2026-12-07", fim: "2026-12-13" };
  const data = buildDashboard([plannedCorrective], plan, labor, null, range, true);
  assert.deepEqual(data.sectorPending.map((item) => item.wonum), ["E-PLANNED"]);
  assert.deepEqual(data.pending.map((item) => item.wonum), ["E-PLANNED"]);
  assert.deepEqual(selectedPreparationOrders([plannedCorrective]).map((item) => item.wonum), ["E-PLANNED"]);
});

test("overdue uses finish before compared with planning period start", () => {
  assert.equal(isOverdueForPlanningPeriod(order("BEFORE", { fnlconstraint: "2026-11-30" }), "2026-12-21"), true);
  assert.equal(isOverdueForPlanningPeriod(order("WFSCH-LATE", { fnlconstraint: "2026-11-30", schedstart: "2026-12-01", atribuicoes: [{ laborcode: "B1", inicio: "01/12/2026", assignment_status: "ASSIGNED" }] }, "WFSCH"), "2026-12-21"), true);
  assert.equal(isOverdueForPlanningPeriod(order("WSCH-LATE", { fnlconstraint: "2026-11-30", schedstart: "2026-12-01", atribuicoes: [{ laborcode: "B1", inicio: "01/12/2026", assignment_status: "ASSIGNED" }] }, "WSCH"), "2026-12-21"), true);
  assert.equal(isOverdueForPlanningPeriod(order("PREPARED-COMPLETE", { fnlconstraint: "2026-11-30", schedstart: "2026-12-01", atribuicoes: [{ laborcode: "B1", inicio: "01/12/2026", assignment_status: "ASSIGNED" }] }, "PREPARED"), "2026-12-21"), false);
  assert.equal(isOverdueForPlanningPeriod(order("PREPARED-INCOMPLETE", { fnlconstraint: "2026-11-30", schedstart: "", atribuicoes: [] }, "PREPARED"), "2026-12-21"), true);
  assert.equal(isOverdueForPlanningPeriod(order("EQUAL", { fnlconstraint: "2026-12-21" }), "2026-12-21"), false);
  assert.equal(isOverdueForPlanningPeriod(order("AFTER", { fnlconstraint: "2026-12-30" }), "2026-12-21"), false);
  assert.equal(isOverdueForPlanningPeriod(order("EMPTY", {}), "2026-12-21"), false);
});

test("target date or start-not-before plus target date must be inside period", () => {
  assert.equal(isStartWithinPlanningPeriod(order("TARGET", { targstartdate: "2026-12-23" }), "2026-12-21", "2026-12-27"), true);
  assert.equal(isStartWithinPlanningPeriod(order("TARGET-FINISH", { targcompdate: "2026-12-25" }), "2026-12-21", "2026-12-27"), true);
  assert.equal(isStartWithinPlanningPeriod(order("WINDOW", { sneconstraint: "2026-12-22", targstartdate: "2026-12-24", targcompdate: "2026-12-26" }), "2026-12-21", "2026-12-27"), true);
  assert.equal(isStartWithinPlanningPeriod(order("OUTSIDE", { sneconstraint: "2026-12-20", targstartdate: "2026-12-28" }), "2026-12-21", "2026-12-27"), false);
  assert.equal(isStartWithinPlanningPeriod(order("EMPTY", {}), "2026-12-21", "2026-12-27"), false);
});

test("finish before does not define within-period", () => {
  assert.equal(isStartWithinPlanningPeriod(order("NO-TARGET", { fnlconstraint: "2026-12-20" }), "2026-12-21", "2026-12-27"), false);
  assert.equal(isStartWithinPlanningPeriod(order("NO-TARGET-EQUAL", { fnlconstraint: "2026-12-21" }), "2026-12-21", "2026-12-27"), false);
  assert.equal(isStartWithinPlanningPeriod(order("NO-TARGET-AFTER", { fnlconstraint: "2026-12-30" }), "2026-12-21", "2026-12-27"), false);
});

test("anticipable requires start-not-before in or before period and target after period end", () => {
  assert.equal(isFutureStartOrder(order("BEFORE", { sneconstraint: "2026-12-10", targcompdate: "2026-12-28" }), "2026-12-21", "2026-12-27"), true);
  assert.equal(isFutureStartOrder(order("INSIDE", { sneconstraint: "2026-12-24", targstartdate: "2026-12-29" }), "2026-12-21", "2026-12-27"), true);
  assert.equal(isFutureStartOrder(order("TARGET-INSIDE", { sneconstraint: "2026-12-24", targcompdate: "2026-12-26" }), "2026-12-21", "2026-12-27"), false);
  assert.equal(isFutureStartOrder(order("START-AFTER", { sneconstraint: "2026-12-28", targcompdate: "2026-12-29" }), "2026-12-21", "2026-12-27"), false);
  assert.equal(isFutureStartOrder(order("EMPTY", {}), "2026-12-21", "2026-12-27"), false);
});

test("future start is anticipable even when finish constraint is already past", () => {
  const future = order("FUTURE", { worktype: "I", description: "PM futura", sneconstraint: "2026-12-23", fnlconstraint: "2026-11-30", status: "PREPARED" }, "PREPARED");
  assert.equal(isFutureStartOrder(future, new Date("2026-12-18T12:00:00-03:00")), true);

  const waiting = order("WAITING", { worktype: "I", description: "PM aguardando", sneconstraint: "2026-12-23", atribuicoes: [] }, "WSCH");
  assert.equal(isWaitingForPlanningOrder(waiting), true);
  assert.equal(isFutureStartOrder(waiting, new Date("2026-12-18T12:00:00-03:00")), true);

  const past = order("PAST", { worktype: "I", description: "PM passada", sneconstraint: "2026-12-10" }, "PREPARED");
  assert.equal(isFutureStartOrder(past, new Date("2026-12-18T12:00:00-03:00")), false);
});

test("missing estimates remain unknown, zero is a valid estimate, no fake criticality", () => {
  assert.equal(numericField(order("1"), "estlabhrs"), null);
  assert.equal(numericField(order("1", { estlabhrs: 0 }), "estlabhrs"), 0);
  assert.equal(numericField(order("1", { estlabhrs: -2 }), "estlabhrs"), null);
  const data = buildDashboard([order("1", { estlabhrs: 10 }), order("2")], plan, labor, null);
  assert.equal(data.neededHours, 10);
  assert.equal(data.missingHours, 1);
  assert.equal(data.backlogDays, null);
});
test("capacity and executive metrics use saved personnel, function and inclusive dates", () => {
  const data = buildDashboard([order("1", { estlabhrs: 60 })], plan, labor, null);
  assert.equal(data.availableHours, 30);
  assert.equal(data.availability, 25);
  assert.equal(data.backlogDays, 10);
  assert.equal(data.disciplines[0].hours, 30);
  assert.equal(data.daily.length, 5);
  assert.ok(data.daily.every(row => row.capacity === 6));
});
test("corrective KPIs include eligible type E regardless of date and preserve missing estimates", () => {
  const rows = [
    order("E1", { worktype: "E", targstartdate: "2026-11-03", estlabhrs: 8 }),
    order("E2", { worktype: "E", targstartdate: "2026-11-04" }, "WFSCH"),
    order("PM1", { worktype: "S", description: "PM3 teste", targstartdate: "2026-11-03", estlabhrs: 100 }),
    order("OUT", { worktype: "E", targstartdate: "2026-11-12", estlabhrs: 20 }),
    order("DONE", { worktype: "E", targstartdate: "2026-11-03", estlabhrs: 10 }, "COMP"),
  ];
  const data = buildDashboard(rows, plan, labor, null, { inicio: plan.inicio, fim: plan.fim }, true);
  const corrective = portfolio(data.pending, ["E"]);
  assert.equal(corrective.count, 3);
  assert.equal(corrective.hours, 28);
  assert.equal(corrective.missingHours, 1);
  assert.deepEqual(corrective.rows.map(row => row.wonum), ["E1", "E2", "OUT"]);
});
test("absences update both total capacity and the exact calendar day", () => {
  const absent = { ...plan, executantes: [{ ...member, ausencias: ["2026-11-04"] }] };
  const data = buildDashboard([], absent, labor, null);
  assert.equal(data.availableHours, 24);
  assert.equal(data.daily.find(row => row.date === "2026-11-04").capacity, 0);
  assert.equal(data.daily.find(row => row.date === "2026-11-05").capacity, 6);
  assert.equal(data.daily.reduce((sum, row) => sum + row.capacity, 0), 24);
});
test("six-hour selected dates feed executive total and daily capacity, not the shift calendar", () => {
  const selected = { ...plan, inicio: "2026-11-01", fim: "2026-11-08", executantes: [{
    ...member, jornada: "equipe", equipe: 1, capacidade: "dias_6h",
    dias_disponiveis: ["2026-11-01", "2026-11-03", "2026-11-07"],
  }] };
  const data = buildDashboard([], selected, labor, null);
  assert.equal(data.availableHours, 18);
  assert.equal(data.daily.find(row => row.date === "2026-11-01").capacity, 6);
  assert.equal(data.daily.find(row => row.date === "2026-11-02").capacity, 0);
  assert.equal(data.daily.reduce((sum, row) => sum + row.capacity, 0), 18);
  assert.equal(data.disciplines[0].hours, 18);
});
test("period portfolio includes target or scheduled dates inside and intervals crossing the horizon", () => {
  const range = { inicio: "2026-11-02", fim: "2026-11-06" };
  const rows = [
    order("target-start", { worktype: "E", targstartdate: "2026-11-01T00:00:00-03:00", targcompdate: "2026-11-03T00:00:00-03:00", estlabhrs: 3 }),
    order("target-end-only", { worktype: "E", targstartdate: "2026-11-09", targcompdate: "2026-11-06", estlabhrs: 4 }),
    order("scheduled-start", { worktype: "E", schedstart: "2026-11-04T12:00:00Z", estlabhrs: 5 }, "WSCH"),
    order("scheduled-end-only", { worktype: "E", schedfinish: "2026-11-02", estlabhrs: 6 }),
    order("crosses-entire-period", { worktype: "E", schedstart: "2026-10-30", schedfinish: "2026-11-10", estlabhrs: 7 }, "WSCH"),
    order("outside", { worktype: "E", targstartdate: "2026-11-07", targcompdate: "2026-11-08", schedstart: "2026-11-07", schedfinish: "2026-11-08", estlabhrs: 100 }, "WSCH"),
    order("no-dates", { worktype: "E", estlabhrs: 200 }),
    order("invalid-range", { worktype: "E", targstartdate: "2026-11-05", targcompdate: "2026-11-01", schedstart: "2026-11-09", schedfinish: "2026-11-01" }, "WSCH"),
    order("closed", { worktype: "E", targstartdate: "2026-11-03", estlabhrs: 500 }, "CLOSE"),
  ];
  assert.deepEqual(rows.map(row => orderInPeriod(row, range.inicio, range.fim)),
    [true, true, true, true, true, false, false, true, true]);
  const data = buildDashboard(rows, null, null, null, range, true);
  assert.equal(data.sectorPending.length, 8);
  assert.equal(data.pending.length, 8);
  assert.equal(data.neededHours, 325);
  assert.equal(data.pm.count, 0);
  assert.equal(data.corrective.count, 8);
  assert.equal(buildDashboard(rows, null, null, null).pending.length, 8);
  const noPeriod = buildDashboard(rows, null, null, null, null, true);
  assert.equal(noPeriod.pending.length, 0);
  assert.equal(noPeriod.periodFilterActive, false);
});
test("missing or no-longer-active personnel prevent reporting a confirmed capacity", () => {
  assert.equal(buildDashboard([], null, labor, null).availableHours, null);
  assert.equal(buildDashboard([], plan, { total: 0, profissionais: [] }, null).availableHours, null);
  assert.equal(buildDashboard([], { ...plan, executantes: [] }, labor, null).availableHours, null);
  assert.equal(buildDashboard([], plan, { ...labor, verificacao_nf: { necessaria: true, verificada: false } }, null).availableHours, null);
});
test("portfolio excludes terminal statuses and counts unique equipment", () => {
  const data = buildDashboard([
    order("1", { worktype: "S", description: "PM3 manutenção", assetnum: "PUMP", estlabhrs: 3 }),
    order("2", { worktype: "I", description: " PM2 qualidade ", assetnum: "PUMP", estlabhrs: 4 }),
    order("3", { worktype: "E", estlabhrs: 2 }),
    order("4", { worktype: "S", estlabhrs: 90 }, "CLOSE"),
  ], plan, labor, null);
  assert.equal(data.pending.length, 3);
  assert.equal(data.pm.count, 2);
  assert.equal(data.pm.hours, 7);
  assert.equal(data.pm.assets, 1);
  assert.equal(data.corrective.hours, 2);
  assert.equal(data.corrective.missingAssets, 1);
});
test("preventive PM table only accepts I/S orders whose description starts with PM", () => {
  const rows = [
    order("PM1", { worktype: "I", description: "PM1 ordem de segurança", targstartdate: "2026-11-03", estlabhrs: 2 }),
    order("PM2", { worktype: "S", description: " PM2 ordem de qualidade", targstartdate: "2026-11-03", estlabhrs: 3 }),
    order("PM3", { worktype: "I", description: "pM3 manutenção", targstartdate: "2026-11-03", estlabhrs: 5 }),
    order("NO-PM", { worktype: "S", description: "Inspeção preventiva", targstartdate: "2026-11-03", estlabhrs: 100 }),
    order("PREFIX-NOT", { worktype: "I", description: "Rotina PM3 manutenção", targstartdate: "2026-11-03", estlabhrs: 200 }),
    order("PM-LEAD", { worktype: "I", description: "PM1 planejada", targstartdate: "2026-11-03", lead: "B114376", estlabhrs: 8 }),
    order("PM-SCHEDULED", { worktype: "S", description: "PM2 planejada", targstartdate: "2026-11-03", schedstart: "2026-11-03T08:00:00-03:00", estlabhrs: 10 }),
    order("PM-FULL", { worktype: "I", description: "PM3 planejada", targstartdate: "2026-11-03", lead: "B114376", schedstart: "2026-11-03T08:00:00-03:00", estlabhrs: 12 }),
    order("E-PM", { worktype: "E", description: "PM3 manutenção corretiva", targstartdate: "2026-11-03", estlabhrs: 7 }),
  ];
  const data = buildDashboard(rows, null, null, null, { inicio: "2026-11-02", fim: "2026-11-06" }, true);
  assert.deepEqual(data.pm.rows.map((row) => row.wonum), ["PM1", "PM2", "PM3"]);
  assert.equal(data.pm.count, 3);
  assert.equal(data.pm.hours, 10);
  assert.equal(data.pmExcluded, 2);
  assert.equal(data.pmAlreadyPlannedExcluded, 3);
  assert.deepEqual(data.pmAllRows.map((row) => cellText(row, "planning_status")), [
    "Não verificada", "Não verificada", "Não verificada", "Parcial", "Parcial", "Parcial",
  ]);
  assert.deepEqual(data.corrective.rows.map((row) => row.wonum), ["E-PM"]);
});
test("type E bypasses planning dates while PM retains the planning-window filter", () => {
  const range = { inicio: "2026-10-26", fim: "2026-10-30" };
  const data = buildDashboard([
    order("E-inside", { worktype: "E", sneconstraint: "2026-10-28T08:00:00-03:00", fnlconstraint: "2026-11-02T18:00:00-03:00", estlabhrs: 2 }),
    order("E-outside", { worktype: "E", sneconstraint: "2027-01-01", fnlconstraint: "2027-01-02", estlabhrs: 3 }),
    order("E-no-dates", { worktype: "E", estlabhrs: 5 }),
    order("PM-inside", { worktype: "I", description: "PM1 preventiva", sneconstraint: "2026-10-25", fnlconstraint: "2026-10-29", estlabhrs: 4 }),
    order("PM-outside", { worktype: "S", description: "PM3 atividade", sneconstraint: "2027-01-01", fnlconstraint: "2027-01-02", estlabhrs: 10 }),
    order("E-closed", { worktype: "E", sneconstraint: "2026-10-28", estlabhrs: 30 }, "CLOSE"),
  ], null, null, null, range, true);
  assert.deepEqual(data.corrective.rows.map(o => o.wonum), ["E-inside", "E-outside", "E-no-dates"]);
  assert.equal(data.pm.count, 1);
    assert.equal(data.neededHours, 14);
  assert.equal(data.pending.length, 4);
});
test("daily load only uses scheduled starts, not targets; timezone is Brasilia", () => {
  assert.equal(localDate("2026-11-03T01:00:00Z"), "2026-11-02");
  const data = buildDashboard([
    order("1", { worktype: "E", schedstart: "2026-11-03T01:00:00Z", schedfinish: "2026-11-04T14:00:00Z", estlabhrs: 8 }, "WSCH"),
    order("2", { worktype: "E", targstartdate: "2026-11-02T10:00:00-03:00", estlabhrs: 10 }),
    order("3", { worktype: "E", schedstart: "2026-11-03T10:00:00Z", schedfinish: "2026-11-01T10:00:00Z", estlabhrs: 2 }, "WSCH"),
  ], plan, labor, null);
  assert.equal(data.daily[0].demand, 8);
  assert.equal(data.gantt.length, 1);
  assert.equal(data.daily[0].orders, 1);
});
test("global adjustments count in total but are not silently spread across days", () => {
  const data = buildDashboard([], { ...plan, executantes: [{ ...member, ajuste_horas: -6 }] }, labor, null);
  assert.equal(data.availableHours, 24);
  assert.equal(data.adjustments, -6);
  assert.equal(data.daily.reduce((sum, row) => sum + row.capacity, 0), 30);
});
test("official calendar exceptions cannot become zero capacity by default", () => {
  const calendar = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "database", "catalogos", "turnos-2026.json"), "utf8"));
  const shifted = { ...plan, inicio: "2026-11-01", fim: "2026-11-08", executantes: [{ ...member, jornada: "equipe", equipe: 1, ajustes_datas: {} }] };
  assert.equal(buildDashboard([], shifted, labor, calendar).availableHours, null);
  shifted.executantes[0].ajustes_datas = { "2026-11-03": 6, "2026-11-05": 7 };
  assert.equal(buildDashboard([], shifted, labor, calendar).availableHours, 45);
  assert.equal(daysBetween("2026-12-31", "2027-01-01").length, 2);
});
test("preparation Pareto sums planned hours by named specialty and shows selected capacity", () => {
  const range = { inicio: "2026-11-02", fim: "2026-11-06" };
  const rows = [
    order("PM-1", { worktype: "I", description: "PM1 preventiva", targstartdate: "2026-11-03", wplabor: [
      { especialidade: "180", "horas normais": "1:30" },
      { especialidade: "180", "horas normais": "0:30" },
      { especialidade: "300", laborhrs: 2 },
    ] }),
    order("PM-2", { worktype: "S", description: "PM2 qualidade", targstartdate: "2026-11-03", wplabor: [{ craft: "180", laborhrs: 3 }] }),
    order("E-1", { worktype: "E", targstartdate: "2026-11-03", wplabor: [
      { especialidade: "180", "horas normais": "2,0" }, { especialidade: "240", laborhrs: 1 },
    ] }),
    order("E-no-specialty-1", { worktype: "E", targstartdate: "2026-11-03", wplabor: [] }),
    order("E-no-specialty-2", { worktype: "E", targstartdate: "2026-11-03", wplabor: [{ quantity: "2", laborhrs: 4 }] }),
    order("PM-complete", { worktype: "I", description: "PM3 completa", targstartdate: "2026-11-03", wplabor: [{ craft: "300", quantity: "1" }] }),
    order("closed", { worktype: "E", targstartdate: "2026-11-03", wplabor: [{ especialidade: "999" }] }, "CLOSE"),
    order("not-pm", { worktype: "S", description: "Inspeção", targstartdate: "2026-11-03", wplabor: [{ especialidade: "888" }] }),
  ];
  const names = new Map([["180", "Mechanic"], ["240", "Electrician High Voltage"]]);
  const capacity = new Map([["180", 12], ["300", 4], ["240", 8]]);
  assert.deepEqual(preparationOrders(rows, range).map(row => row.wonum), ["PM-1", "PM-2", "E-1"]);
  assert.deepEqual(specialtyPareto(rows, "pm", range, names, capacity, true), [
    { label: "Mechanic", value: 5, availableHours: 12 }, { label: "300", value: 2, availableHours: 4 },
  ]);
  assert.deepEqual(specialtyPareto(rows, "corretiva", range, names, capacity, true), [
    { label: "Mechanic", value: 2, availableHours: 12 }, { label: "Electrician High Voltage", value: 1, availableHours: 8 },
  ]);
  assert.deepEqual(specialtyPareto(rows, "all", range, names, capacity, true), [
    { label: "Mechanic", value: 7, availableHours: 12 },
    { label: "300", value: 2, availableHours: 4 },
    { label: "Electrician High Voltage", value: 1, availableHours: 8 },
  ]);
  assert.deepEqual(specialtyPareto(rows, "all", range, names, new Map(), true)
    .map(item => item.availableHours), [0, 0, 0]);
});
test("selected specialty collection ignores the date window and includes incomplete type E orders", () => {
  const rows = [
    order("overdue-pm", { worktype: "I", description: "PM3 preventiva", fnlconstraint: "2026-11-30", wplabor: [] }),
    order("e-without-specialty", { worktype: "E", wplabor: [] }),
    order("e-with-specialty", { worktype: "E", wplabor: [{ craft: "180" }] }),
    order("pm-complete", { worktype: "S", description: "PM2 preventiva", wplabor: [{ craft: "180", quantity: "1" }] }),
    order("closed-pm", { worktype: "I", description: "PM1 preventiva", wplabor: [] }, "CLOSE"),
    order("not-pm", { worktype: "I", description: "Inspeção", wplabor: [] }),
  ];
  assert.deepEqual(selectedPreparationOrders(rows).map(row => row.wonum), ["overdue-pm", "e-without-specialty", "e-with-specialty"]);
});
