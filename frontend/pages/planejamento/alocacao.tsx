import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { startTransition, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowRight, CalendarDays, CheckCircle2, CircleHelp, Clock3, Cog, Database, Download, ExternalLink, Gauge, GripVertical, Import, List, LoaderCircle, Pencil, RefreshCw, Save, Search, Send, Sparkles, Star, Target, Undo2, UserPlus, UsersRound, Wrench, X, SlidersHorizontal, ChevronLeft, ChevronRight, Zap } from "lucide-react";
import {
  addOrdersToPlan, applyBmaPlanningImport, downloadBmaPlanningResults, downloadPersonSchedule, downloadPersonSchedulesZip, downloadSchedule, getBmaPageMonitor, getBmaSendStatus, getWorkPlan, importPlanningFromBma, openOrderInBma, orderKey, refreshPlanOrders, saveWorkPlan, sendPlanningToBmaReader, stopBmaPageMonitor, publishScheduleToSharePoint,
  refreshPlanSpecialties, suggestWorkPlan, getWorkflowProgress, recordSharePointPublished, type WorkflowProgress,
  type Allocation, type BmaPageMonitor, type BmaSendStatus, type BmaPlanningResult, type PlanChange, type Requirement, type WorkPlan,
} from "@/services/pcm";
import { listarOrdensTrabalho, obterCalendarioTurnos, obterSincronizacao, sincronizarOrdensTrabalho, type CalendarioTurnos } from "@/services/api";
import LaborPlanningModal from "@/components/LaborPlanningModal";
import PlanningWorkflowSteps from "@/components/PlanningWorkflowSteps";
import PlanningDocumentsCenter from "@/components/PlanningDocumentsCenter";
import WorkflowNavigationButton from "@/components/WorkflowNavigationButton";
import { cellText, hasExistingPlanningInfo, isCorrectiveAvailable, normalize } from "@/utils/orderFilters";
import { daysBetween, formatNumber, localDate, numericField } from "@/utils/pcmDashboard";
import { formatPlanningDate, turnoPlanejadoNoDia, type TurnoPlanejado } from "@/utils/laborPlanning";
import { activityMode, activityCategory, activityDateConstraintError, activityDateStatus, activityDateWarning, activityPlanningComplete, addLaborHelper, allocatedDuration, availableDay, conflictingBlocks, dayLoad, isGalleryBmaStatus, isOverduePm, laborHelperCandidates, materializePositionedOrders, orderPeriodState, provisionalDayLoad, distributeBatch, pendingActivity, prepareDraggedOrder, returnOrderToPortfolio, weeklyBalance, weekStart, resequenceWeek } from "@/utils/workPlanning";
import OrderDetails from "@/components/OrderDetails";
import { matchesOrderSpecialty, missingPlanningData, orderSpecialties, plannedLabor, preparationRequirements, underAllocatedPreparationOrders } from "@/utils/plannedLabor";

const input = "w-full rounded-lg border border-border bg-surface-elevated p-2 text-sm text-foreground placeholder:text-muted-foreground";
const GALLERY_PAGE_SIZE = 8;
type GalleryFilter = "all" | "overdue" | "pm" | "corretiva";
type ScheduleViewMode = "grid" | "load" | "team" | "list";
type ListDeadlineFilter = "all" | "overdue" | "within" | "future" | "unknown";
type ListTargetDateFilter = "all" | "within" | "before" | "after" | "missing";
type ListAssignmentDraft = { day: string; personId: string };
type SpecialtyMetric = "quantity" | "percentage";
type LaborMetric = "hours" | "orders";
type DragPayload = { ot: string; bloco?: string; origem?: string; lote?: string[] };
type DescriptionTooltip = { description: string; longDescription: string; left: number; top: number };
const describeError = (error: unknown) => error instanceof Error ? error.message : "Falha na operação de planejamento.";
const sameWorkflowProgress = (left: WorkflowProgress | null, right: WorkflowProgress) => {
  if (!left) return false;
  return left.revision === right.revision
    && left.completed.length === right.completed.length
    && left.completed.every((value, index) => value === right.completed[index])
    && left.available.length === right.available.length
    && left.available.every((value, index) => value === right.available[index])
    && (left.sectors?.length ?? 0) === (right.sectors?.length ?? 0)
    && (left.sectors ?? []).every((value, index) => value === right.sectors?.[index]);
};
const BMA_BADGES: Record<string, [string, string]> = {
  planejada: ["Planejada no BMA", "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"],
  ja_planejada: ["Já planejada no BMA", "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"],
  pendente_planejador: ["Revisar planejamento", "border-amber-400/50 bg-amber-400/15 text-amber-200"],
  erro: ["Erro no envio ao BMA", "border-rose-400/50 bg-rose-400/15 text-rose-200"],
  nao_encontrada: ["Não encontrada no BMA", "border-rose-400/50 bg-rose-400/15 text-rose-200"],
};
const dayMonth = (value: string) => {
  const day = localDate(value);
  return day ? `${day.slice(8, 10)}/${day.slice(5, 7)}` : "—";
};
const targetDateWindow = (order: WorkPlan["ordens"][number], plan: WorkPlan): Exclude<ListTargetDateFilter, "all"> => {
  const start = localDate(cellText(order, "targstartdate")) || localDate(cellText(order, "targcompdate"));
  const end = localDate(cellText(order, "targcompdate")) || start;
  if (!start || !end) return "missing";
  if (end < plan.inicio) return "before";
  if (start > plan.fim) return "after";
  return "within";
};
const formatHours = (value: number) => value.toLocaleString("pt-BR", {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const metricButtonClass = (active: boolean) => active
  ? "bg-primary text-primary-foreground shadow-sm"
  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground";
const specialtyIcon = (name: string) => {
  const normalized = name.toLocaleLowerCase("pt-BR");
  if (normalized.includes("sem especialidade")) return CircleHelp;
  if (normalized.includes("eletric")) return Zap;
  if (normalized.includes("instrument")) return Gauge;
  if (normalized.includes("eletromec") || normalized.includes("mecân")) return Cog;
  return Wrench;
};
const personInitials = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return `${words[0][0]}${words[words.length - 1][0]}`.toLocaleUpperCase("pt-BR");
  return (words[0]?.slice(0, 2) || "—").toLocaleUpperCase("pt-BR");
};
const ASSIGNMENT_SHIFTS = [
  { id: "ADM", start: 8, label: "ADM" },
  { id: "A", start: 0, label: "A · 00:00–08:00" },
  { id: "B", start: 8, label: "B · 08:00–16:00" },
  { id: "C", start: 16, label: "C · 16:00–00:00" },
] as const;
type AssignmentShiftId = typeof ASSIGNMENT_SHIFTS[number]["id"];
const weekdayLabels = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const planningWeekday = (day: string) => weekdayLabels[new Date(`${day}T12:00:00`).getDay()];
function personDailyShift(person: WorkPlan["pessoas"][number], day: string, plan: WorkPlan,
  calendar: CalendarioTurnos | null): TurnoPlanejado | null {
  const member = plan.equipe.executantes.find((item) => item.orgid === person.orgid && item.matricula === person.matricula);
  return member ? turnoPlanejadoNoDia(member, day, calendar) : null;
}
function personAssignmentShifts(person: WorkPlan["pessoas"][number], day: string, plan: WorkPlan,
  calendar: CalendarioTurnos | null): AssignmentShiftId[] {
  const shift = personDailyShift(person, day, plan, calendar);
  return shift && shift !== "F" && shift !== "X" ? [shift] : [];
}
function personCanWorkShift(person: WorkPlan["pessoas"][number], day: string, plan: WorkPlan,
  calendar: CalendarioTurnos | null, selectedShift: typeof ASSIGNMENT_SHIFTS[number]): boolean {
  return personAssignmentShifts(person, day, plan, calendar).some((shiftId) =>
    ASSIGNMENT_SHIFTS.find((shift) => shift.id === shiftId)?.start === selectedShift.start);
}
function assignmentShiftLoad(plan: WorkPlan, personIds: string[], day: string, startHour: number) {
  const endHour = startHour + 8;
  const occupied = Math.max(0, ...personIds.map((personId) => plan.blocos
    .filter((block) => block.dia === day && block.executantes.includes(personId))
    .reduce((hours, block) => hours + Math.max(0,
      Math.min(endHour, block.inicio + block.horas) - Math.max(startHour, block.inicio)), 0)));
  return { occupied, available: Math.max(0, 8 - occupied) };
}
const dayMonthRange = (startValue: string, endValue: string) => {
  const start = localDate(startValue), end = localDate(endValue);
  const includeYear = !!start && !!end && start.slice(0, 4) !== end.slice(0, 4);
  const format = (day: string | null) => {
    if (!day) return "—";
    return includeYear ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
      : `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  };
  return { start: format(start), end: format(end) };
};

export default function AllocationPage({ planId }: { planId?: string } = {}) {
  const router = useRouter();
  const id = planId ?? (typeof router.query.plano === "string" ? router.query.plano : "");
  const [plan, setPlan] = useState<WorkPlan | null>(null);
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>("pm");
  const [scheduleViewMode, setScheduleViewMode] = useState<ScheduleViewMode>("grid");
  const [specialtyMetric, setSpecialtyMetric] = useState<SpecialtyMetric>("quantity");
  const [laborMetric, setLaborMetric] = useState<LaborMetric>("hours");
  const [descriptionTooltip, setDescriptionTooltip] = useState<DescriptionTooltip | null>(null);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [specialtyFilter, setSpecialtyFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [listStatusFilter, setListStatusFilter] = useState("");
  const [listDeadlineFilter, setListDeadlineFilter] = useState<ListDeadlineFilter>("all");
  const [listTargetDateFilter, setListTargetDateFilter] = useState<ListTargetDateFilter>("all");
  const [listAssignmentDrafts, setListAssignmentDrafts] = useState<Record<string, ListAssignmentDraft>>({});
  const [limit, setLimit] = useState(GALLERY_PAGE_SIZE);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [bmaMonitorId, setBmaMonitorId] = useState("");
  const [bmaMonitor, setBmaMonitor] = useState<BmaPageMonitor | null>(null);
  const [bmaMonitorError, setBmaMonitorError] = useState("");
  const [bmaStatus, setBmaStatus] = useState<Record<string, BmaSendStatus>>({});
  const [dirty, setDirty] = useState(false);
  const [specialtiesRefreshed, setSpecialtiesRefreshed] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [blockId, setBlockId] = useState("");
  const [day, setDay] = useState("");
  const [hours, setHours] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [executantFilter, setExecutantFilter] = useState<string[] | null>(null);
  const [orderFilterDialogOpen, setOrderFilterDialogOpen] = useState(false);
  const [executantFilterDialogOpen, setExecutantFilterDialogOpen] = useState(false);
  const [draftSearch, setDraftSearch] = useState("");
  const [draftSpecialtyFilter, setDraftSpecialtyFilter] = useState("");
  const [draftCategoryFilter, setDraftCategoryFilter] = useState("");
  const [draftExecutantFilter, setDraftExecutantFilter] = useState<string[] | null>(null);
  const [crewChoice, setCrewChoice] = useState<{ key: string; person: string; day: string; exactDay: boolean; replaceExisting: boolean } | null>(null);
  const [crewChoiceSelection, setCrewChoiceSelection] = useState<string[]>([]);
  const [crewChoiceError, setCrewChoiceError] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [workflowStep, setWorkflowStep] = useState(3);
  const [workflowProgress, setWorkflowProgress] = useState<WorkflowProgress | null>(null);
  const [pdfReady, setPdfReady] = useState(false);
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const [pdfZipConfirmOpen, setPdfZipConfirmOpen] = useState(false);
  const [selectedPdfPeople, setSelectedPdfPeople] = useState<string[]>([]);
  const [pdfPeopleSearch, setPdfPeopleSearch] = useState("");
  const [ordersDialogOpen, setOrdersDialogOpen] = useState(false);
  const [databaseOrders, setDatabaseOrders] = useState<WorkPlan["ordens"]>([]);
  const [databaseOrderSearch, setDatabaseOrderSearch] = useState("");
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState("");
  const [selectedDatabaseOrders, setSelectedDatabaseOrders] = useState<string[]>([]);
  const [assignmentListOpen, setAssignmentListOpen] = useState(false);
  const [assignmentListSearch, setAssignmentListSearch] = useState("");
  const [assignmentTypeFilter, setAssignmentTypeFilter] = useState<"all" | "pm" | "corretiva">("all");
  const [assignmentSpecialtyFilter, setAssignmentSpecialtyFilter] = useState("");
  const [assignmentSelections, setAssignmentSelections] = useState<Record<string, string[]>>({});
  const [assignmentDates, setAssignmentDates] = useState<Record<string, string>>({});
  const [assignmentShifts, setAssignmentShifts] = useState<Record<string, AssignmentShiftId | "">>({});
  const [assignmentCalendar, setAssignmentCalendar] = useState<CalendarioTurnos | null>(null);
  const [assignmentCalendarLoaded, setAssignmentCalendarLoaded] = useState(false);
  const [assignmentPeopleOpenOt, setAssignmentPeopleOpenOt] = useState("");
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [bmaSendFinished, setBmaSendFinished] = useState(false);
  const [laborHelperSelections, setLaborHelperSelections] = useState<Record<string, string>>({});
  const [laborOvertimeHours, setLaborOvertimeHours] = useState<Record<string, string>>({});
  const [laborHelperModalOt, setLaborHelperModalOt] = useState("");
  const [preflightPending, setPreflightPending] = useState(false);
  const [sharePointLocation, setSharePointLocation] = useState("");
  const [dropTarget, setDropTarget] = useState("");
  const [dropTargetTone, setDropTargetTone] = useState<"target" | "window" | "outside" | "late" | null>(null);
  const [draggedOrderKey, setDraggedOrderKey] = useState("");
  const [insertionTarget, setInsertionTarget] = useState("");
  const gallery = useRef<HTMLDivElement>(null);
  const scheduleScroll = useRef<HTMLDivElement>(null);
  const [scheduleEdges, setScheduleEdges] = useState({ left: false, right: true });
  function updateScheduleEdges() {
    const element = scheduleScroll.current;
    if (element) setScheduleEdges({ left: element.scrollLeft > 1,
      right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1 });
  }
  useEffect(() => {
    const element = scheduleScroll.current;
    if (!element) return;
    const observer = new ResizeObserver(updateScheduleEdges);
    observer.observe(element);
    updateScheduleEdges();
    return () => observer.disconnect();
  }, [plan?.id, workflowStep, executantFilter]);
  const handleDrag = useRef<{ payload: DragPayload; x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const activeDraggedOrder = useRef("");
  const suppressCardClick = useRef(false);
  const navigationSaving = useRef(false);
  const workflowNavigationInFlight = useRef(false);
  const savedNavigation = useRef<string | null>(null);
  const sharePointCompletionHandled = useRef("");
  const sharePointCompletesWorkflow = useRef(true);
  const activeWorkflowStep = workflowStep === 3 ? 4 : workflowStep === 4 ? 5 : workflowStep >= 5 ? 6 : workflowStep;
  const isPlanningHorizonStep = workflowStep === 4;
  const isBmaSendStep = workflowStep === 5;
  const isDocumentCompletionStep = workflowStep === 6;
  const unsavedPlan = useRef<WorkPlan | null>(null);
  const editVersion = useRef(0);
  const saveInFlight = useRef<Promise<WorkPlan | undefined> | null>(null);
  unsavedPlan.current = dirty ? plan : null;
  async function saveAndNavigate(url: Parameters<typeof router.push>[0]) {
    if (navigationSaving.current) return;
    navigationSaving.current = true;
    try {
      const saved = await save(unsavedPlan.current);
      if (!saved) return;
      if (typeof url === "string") savedNavigation.current = url;
      else {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(url.query ?? {})) {
          if (Array.isArray(value)) value.forEach((item) => {
            if (item !== null && item !== undefined) query.append(key, String(item));
          });
          else if (value !== null && value !== undefined) query.set(key, String(value));
        }
        savedNavigation.current = `${url.pathname ?? router.pathname}${query.size ? `?${query}` : ""}${url.hash ?? ""}`;
      }
      await router.push(url);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      navigationSaving.current = false;
      savedNavigation.current = null;
    }
  }
  const [handleDragging, setHandleDragging] = useState(false);
  function navigateWorkflow(step: number) {
    if (workflowNavigationInFlight.current || step === workflowStep) return;
    if (step > 3 && (dirty || !workflowProgress?.available[step - 1])) return;
    const target = step <= 2
      ? { pathname: "/planejamento", query: { ...router.query, etapa: step, fase: undefined, setor: plan?.setores ?? router.query.setor } }
      : step === 3
        ? { pathname: "/planejamento", query: { ...router.query, etapa: 3, fase: undefined, setor: plan?.setores ?? router.query.setor } }
        : { pathname: router.pathname, query: { ...router.query, etapa: 4, fase: step } };
    const finishNavigation = () => { workflowNavigationInFlight.current = false; };
    if (dirty || saveInFlight.current) {
      workflowNavigationInFlight.current = true;
      void saveAndNavigate(target).then(finishNavigation, finishNavigation);
      return;
    }
    workflowNavigationInFlight.current = true;
    if (step <= 3) {
      void router.push(target).then(finishNavigation, finishNavigation);
      return;
    }
    startTransition(() => {
      setWorkflowStep(step);
      void router.replace(target, undefined, { shallow: true }).then(finishNavigation, finishNavigation);
    });
  }
  function navigateSidebarWorkflow(step: number) {
    if (step <= 3) {
      navigateWorkflow(step);
      return;
    }
    const phase = step === 4 ? 3 : step === 5 ? 4 : 6;
    if (workflowNavigationInFlight.current || phase === workflowStep) return;
    if (dirty || !workflowProgress?.available[step - 1]) return;
    workflowNavigationInFlight.current = true;
    startTransition(() => {
      setWorkflowStep(phase);
      void router.replace({ pathname: router.pathname, query: { ...router.query, etapa: 4, fase: phase } }, undefined, { shallow: true })
        .then(() => { workflowNavigationInFlight.current = false; }, () => { workflowNavigationInFlight.current = false; });
    });
  }
  function returnToScheduleBoard() {
    setWorkflowStep(3);
    void router.replace({ pathname: router.pathname, query: { ...router.query, etapa: 4, fase: 3 } }, undefined, { shallow: true });
  }
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const progress = await getWorkflowProgress(plan.id);
        if (cancelled) return;
        setWorkflowProgress(current => sameWorkflowProgress(current, progress) ? current : progress);
        setPdfReady(progress.completed[3]);
        setBmaSendFinished(progress.completed[4]);
        const requested = Number(router.query.fase) || 3;
        setWorkflowStep(requested >= 3 && requested <= 6 && progress.available[requested - 1] ? requested : 3);
      } catch {
        if (!cancelled) setWorkflowProgress(null);
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [plan?.id, plan?.revisao, router.query.fase]);
  function closeLaborHelperModal() {
    setLaborHelperModalOt("");
    if (preflightPending) {
      setPreflightPending(false);
      setMessage("Envio cancelado. Nenhuma sessão do BMA foi iniciada.");
    }
  }
  function highlightDropTarget(person: string, targetDay?: string) {
    setDropTarget(`${person}:${targetDay ?? "nome"}`);
    const order = plan?.ordens.find((item) => orderKey(item) === activeDraggedOrder.current);
    setDropTargetTone(targetDay && order ? activityDateStatus(order, targetDay) : null);
  }
  function clearDropTarget() {
    setDropTarget(""); setDropTargetTone(null);
  }
  useEffect(() => {
    if (!editorOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const editor = document.getElementById("activity-editor");
    editor?.querySelector<HTMLButtonElement>("button")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setEditorOpen(false); return; }
      if (event.key !== "Tab") return;
      const elements = Array.from(editor?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), summary") ?? []);
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [editorOpen]);
  useEffect(() => {
    if (!ordersDialogOpen || !plan) return;
    let cancelled = false;
    setOrdersLoading(true); setOrdersError(""); setSelectedDatabaseOrders([]);
    listarOrdensTrabalho(plan.setores, ["WSCH", "PREPARED", "WFSCH"])
      .then((orders) => { if (!cancelled) setDatabaseOrders(orders); })
      .catch((reason: unknown) => {
        if (!cancelled) setOrdersError(reason instanceof Error ? reason.message : "Falha ao carregar as OTs do banco.");
      })
      .finally(() => { if (!cancelled) setOrdersLoading(false); });
    return () => { cancelled = true; };
  }, [ordersDialogOpen, plan?.id, plan?.revisao]);

  useEffect(() => {
    if (!laborHelperModalOt) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = document.getElementById("labor-helper-dialog");
    dialog?.querySelector<HTMLElement>("button:not(:disabled), select:not(:disabled)")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape") { closeLaborHelperModal(); return; }
      if (event.key !== "Tab") return;
      const elements = Array.from(dialog?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
      ) ?? []);
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [laborHelperModalOt, preflightPending]);

  useEffect(() => {
    if (!handleDragging) return;
    let frame: number;
    const scroll = () => {
      const drag = handleDrag.current;
      if (!drag) return;
      const dy = drag.y > window.innerHeight - 80 ? 16 : drag.y < 80 ? -16 : 0;
      if (dy) window.scrollBy(0, dy);
      const scroller = document.getElementById("schedule-scroll");
      if (scroller) {
        const bounds = scroller.getBoundingClientRect();
        if (drag.x > bounds.left && drag.y > bounds.top && drag.y < bounds.bottom) {
          window.scrollBy(drag.x > bounds.right - 55 ? 14 : drag.x < bounds.left + 55 ? -14 : 0,
            drag.y > bounds.bottom - 55 ? 14 : drag.y < bounds.top + 55 ? -14 : 0);
        }
      }
      const target = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>("[data-person]");
      if (target?.dataset.person) highlightDropTarget(target.dataset.person, target.dataset.day);
      else clearDropTarget();
      const block = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>("[data-schedule-block]");
      setInsertionTarget(drag.payload.bloco && block && target ? `${target.dataset.person}:${block.dataset.scheduleBlock}` : "");
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [handleDragging]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setPlan(null); setError(""); setBusy(true);
    getWorkPlan(id).then((doc) => {
      if (cancelled) return;
      setPlan(doc); setDay(doc.inicio);
      setGalleryFilter(router.query.modo === "corretiva" ? "corretiva" : "pm");
      setDirty(false);
      setSpecialtiesRefreshed(false);
    }).catch((failure: unknown) => { if (!cancelled) setError(describeError(failure)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (!plan || assignmentCalendarLoaded) return;
    let cancelled = false;
    void obterCalendarioTurnos().then((calendar) => {
      if (!cancelled) setAssignmentCalendar(calendar);
    }).catch(() => {
      if (!cancelled) setAssignmentCalendar(null);
    }).finally(() => {
      if (!cancelled) setAssignmentCalendarLoaded(true);
    });
    return () => { cancelled = true; };
  }, [plan?.id, assignmentCalendarLoaded]);

  useEffect(() => {
    if (!bmaMonitorId) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const state = await getBmaPageMonitor(bmaMonitorId);
        if (cancelled) return;
        setBmaMonitor(state);
        if (state.mode === "planning_send" && ["completed", "failed", "stopped"].includes(state.status))
          setBmaSendFinished(state.status === "completed" && !state.com_erro && !state.pendentes);
        if (state.mode === "planning_import" && ["completed", "failed", "stopped"].includes(state.status)) setBusy(false);
        if (state.mode === "sharepoint_publish" && state.status === "completed" && state.sharepoint_result
          && sharePointCompletionHandled.current !== bmaMonitorId) {
          sharePointCompletionHandled.current = bmaMonitorId;
          const result = state.sharepoint_result;
          const completesWorkflow = sharePointCompletesWorkflow.current;
          sharePointCompletesWorkflow.current = true;
          setSharePointLocation(result.pasta);
          if (completesWorkflow) {
            const progress = await recordSharePointPublished(plan?.id ?? "", plan?.revisao ?? 0);
            if (cancelled) return;
            setWorkflowProgress(progress);
            setWorkflowStep(6);
            void router.replace({ pathname: router.pathname, query: { ...router.query, fase: 6 } }, undefined, { shallow: true });
          }
          const updatedFiles = Number(result.geral.status === "atualizado")
            + result.pessoais.filter((item) => item.status === "atualizado").length;
          setMessage(completesWorkflow
            ? `Cronograma publicado em ${result.pasta}: PDF geral e ${result.pessoais.length} individual(is). `
              + (updatedFiles ? `${updatedFiles} arquivo(s) existente(s) foram atualizados com a nova versão.` : "Novos arquivos enviados.")
            : `PDF geral e ${result.pessoais.length} PDF(s) individual(is) publicados em ${result.pasta} para o fluxo corporativo de e-mail.`);
        }
        if (state.progress !== 100 && !["completed", "failed", "stopped"].includes(state.status))
          timer = window.setTimeout(() => void poll(), 900);
      } catch (failure) {
        if (!cancelled) setBmaMonitorError(describeError(failure));
      }
    };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [bmaMonitorId]);

  useEffect(() => {
    if (!id || !["completed", "failed", "stopped", undefined].includes(bmaMonitor?.status)) return;
    let cancelled = false;
    getBmaSendStatus(id).then((rows) => {
      if (!cancelled) setBmaStatus(Object.fromEntries(rows.map((row) => [row.numero_ot, row])));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, bmaMonitor?.status]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    router.beforePopState(({ as }) => {
      if (!unsavedPlan.current || savedNavigation.current === as) return true;
      void saveAndNavigate(as);
      return false;
    });
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      router.beforePopState(() => true);
    };
  }, [dirty, plan, router]);

  const days = plan ? daysBetween(plan.inicio, plan.fim) : [];
  const weeks = [...new Set(days.map(weekStart))];
  const conflicts = useMemo(() => plan ? conflictingBlocks(plan) : new Set<string>(), [plan]);
  const currentOrder = plan?.ordens.find((o) => orderKey(o) === selected);
  const requirement = plan?.requisitos[selected];
  const selectedPlacement = plan?.posicionamentos?.find((p) => p.ot === selected);
  const crafts = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of plan?.pessoas ?? []) map.set(JSON.stringify([p.orgid, p.funcao]), `${p.funcao_descricao} (${p.orgid}/${p.funcao})`);
    return [...map];
  }, [plan?.pessoas]);
  const specialtyOptions = useMemo(() => {
    const options = new Map<string, string>();
    if (!plan) return [];
    for (const p of plan.pessoas) options.set(p.funcao, `${p.funcao_descricao} (${p.funcao})`);
    for (const o of plan.ordens) {
      for (const s of orderSpecialties(o, plan.requisitos[orderKey(o)]))
        if (!options.has(s.code)) options.set(s.code, `Especialidade ${s.code}`);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1]));
  }, [plan]);
  const assignmentSpecialtyCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!plan) return counts;
    for (const order of plan.ordens) {
      const key = orderKey(order), requirement = plan.requisitos[key];
      const rows = orderSpecialties(order, requirement);
      const codes = [...new Set(rows.map((row) => row.code).filter(Boolean))];
      for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
      if (!rows.length && !requirement.todas_especialidades)
        counts.set("indefinida", (counts.get("indefinida") ?? 0) + 1);
      if (!plannedLabor(order).length && requirement.todas_especialidades)
        counts.set("qualquer", (counts.get("qualquer") ?? 0) + 1);
    }
    return counts;
  }, [plan]);
  const personOccupancy = useMemo(() => new Map((plan?.pessoas ?? []).map((person) => {
    const capacity = person.dias.filter((day) => day >= plan!.inicio && day <= plan!.fim
      && availableDay(plan!, person.id, day)).length * 8
      + (plan!.horas_extras ?? []).filter((extra) => extra.executante === person.id)
        .reduce((sum, extra) => sum + extra.horas, 0);
    const occupied = plan!.blocos.filter((block) => block.executantes.includes(person.id))
      .reduce((sum, block) => sum + block.horas, 0);
    return [person.id, { capacity, occupied, percentage: capacity ? Math.round(occupied / capacity * 100) : 0 }] as const;
  })), [plan]);
  const pendingBySpecialty = useMemo(() => {
    const counts = new Map<string, number>();
    const pending = new Set<string>();
    if (!plan) return { counts, total: 0 };
    for (const order of plan.ordens) {
      const key = orderKey(order);
      if (!pendingActivity(plan, key) || plan.requisitos[key]?.na_nuvem
        || plan.posicionamentos?.some((placement) => placement.ot === key)) continue;
      pending.add(key);
      const codes = [...new Set(orderSpecialties(order, plan.requisitos[key]).map((specialty) => specialty.code))];
      for (const code of codes.length ? codes : ["indefinida"])
        counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return { counts, total: pending.size };
  }, [plan]);
  const activeOrderFilterCount = Number(!!search.trim()) + Number(!!categoryFilter) + Number(!!specialtyFilter);
  const activeExecutantFilterCount = Number(executantFilter !== null && executantFilter.length < (plan?.pessoas.length ?? 0));
  const filteredExecutants = plan?.pessoas.filter((person) => executantFilter === null || executantFilter.includes(person.id)) ?? [];
  const visibleExecutants = filteredExecutants;
  const teamViewGroups = useMemo(() => {
    const groups = new Map<string, WorkPlan["pessoas"][number][]>();
    for (const person of filteredExecutants) {
      const specialty = person.funcao_descricao || person.funcao || "Sem especialidade";
      const people = groups.get(specialty) ?? [];
      people.push(person);
      groups.set(specialty, people);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right, "pt-BR"));
  }, [filteredExecutants]);
  const matchesGalleryFilters = (order: WorkPlan["ordens"][number]) => {
    if (!plan) return false;
    const key = orderKey(order);
    return pendingActivity(plan, key) && !plan.requisitos[key]?.na_nuvem
      && !plan.posicionamentos?.some((placement) => placement.ot === key)
      && matchesOrderSpecialty(order, plan.requisitos[key], specialtyFilter)
      && (!categoryFilter || activityCategory(order) === categoryFilter)
      && normalize(`${order.wonum} ${cellText(order, "description")} ${cellText(order, "location")}`).includes(normalize(search));
  };
  const overdueVisible = plan?.ordens.filter((order) => activityMode(order) === "pm"
    && isOverduePm(order) && matchesGalleryFilters(order)) ?? [];
  const pmVisible = plan?.ordens.filter((order) => {
    const requirement = plan.requisitos[orderKey(order)];
    return activityMode(order) === "pm"
      && isGalleryBmaStatus(order.status) && !isOverduePm(order)
      && (!hasExistingPlanningInfo(order) || order.planejamento_bma_importado || order.planejamento_adicionado || requirement?.selecionada)
      && matchesGalleryFilters(order);
  }) ?? [];
  const correctiveVisible = plan?.ordens.filter((order) => activityMode(order) === "corretiva"
    && isGalleryBmaStatus(order.status) && isCorrectiveAvailable(order)
    && matchesGalleryFilters(order)) ?? [];
  const visible = galleryFilter === "overdue" ? overdueVisible
    : galleryFilter === "pm" ? [...pmVisible, ...overdueVisible]
      : galleryFilter === "corretiva" ? correctiveVisible
        : [...pmVisible, ...overdueVisible, ...correctiveVisible];
  const galleryCounts = {
    all: pmVisible.length + overdueVisible.length + correctiveVisible.length,
    overdue: overdueVisible.length,
    pm: pmVisible.length + overdueVisible.length,
    corretiva: correctiveVisible.length,
  };
  const listBaseOrders = [...overdueVisible, ...pmVisible, ...correctiveVisible];
  const listStatusOptions = [...new Set(listBaseOrders.map((order) => order.status.trim().toUpperCase()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
  const listVisibleOrders = plan ? listBaseOrders.filter((order) => {
    const deadline = orderPeriodState(order).state;
    return (!listStatusFilter || order.status.trim().toUpperCase() === listStatusFilter)
      && (listDeadlineFilter === "all" || deadline === listDeadlineFilter)
      && (listTargetDateFilter === "all" || targetDateWindow(order, plan) === listTargetDateFilter);
  }) : [];
  const selectedPlanOrders = useMemo(() => plan?.ordens.filter((order) => {
    const requirement = plan.requisitos[orderKey(order)];
    return requirement?.selecionada && !requirement.na_nuvem;
  }) ?? [], [plan]);
  const pendingAllocationCount = useMemo(() => plan ? plan.ordens.filter((order) => {
    const key = orderKey(order), requirement = plan.requisitos[key];
    return requirement?.selecionada && !requirement.na_nuvem
      && pendingActivity(plan, key) && !plan.posicionamentos?.some((placement) => placement.ot === key);
  }).length : 0, [plan]);
  const overduePendingCount = useMemo(() => plan ? plan.ordens.filter((order) =>
    activityMode(order) === "pm" && isOverduePm(order) && pendingActivity(plan, orderKey(order))).length : 0, [plan]);
  const availableCapacityHours = useMemo(() => plan ? plan.pessoas.reduce((sum, person) => sum
    + weeks.reduce((weekHours, week) => weekHours + Math.max(0, weeklyBalance(plan, person.id, week).remaining), 0), 0) : 0,
  [plan, weeks]);
  const selectedLoadHours = useMemo(() => selectedPlanOrders.reduce(
    (sum, order) => sum + (numericField(order, "estlabhrs") ?? 0), 0,
  ), [selectedPlanOrders]);
  const selectedMissingHours = useMemo(() => selectedPlanOrders.filter(
    (order) => numericField(order, "estlabhrs") === null,
  ).length, [selectedPlanOrders]);
  const selectedOrderKeysSet = new Set(selectedPlanOrders.map(orderKey));
  const selectedAllocatedHours = plan?.blocos.reduce((sum, block) => selectedOrderKeysSet.has(block.ot)
    ? sum + block.horas * block.executantes.length : sum, 0) ?? 0;
  const totalAllocatedHours = plan?.blocos.reduce((sum, block) => sum + block.horas * block.executantes.length, 0) ?? 0;
  const hoursToDistribute = Math.max(0, selectedLoadHours - selectedAllocatedHours);
  const totalPeriodCapacity = [...personOccupancy.values()].reduce((sum, person) => sum + person.capacity, 0);
  const availableExecutantsCount = [...personOccupancy.values()].filter((person) => person.capacity > 0).length;
  const projectedOccupancy = totalPeriodCapacity
    ? (totalAllocatedHours + hoursToDistribute) / totalPeriodCapacity * 100 : 0;
  const checked = visible.filter((o) => plan?.requisitos[orderKey(o)].selecionada).map(orderKey);
  const highlightedOrder = plan?.ordens.find((order) => orderKey(order) === draggedOrderKey);
  const displayedStatus = plan ? dirty ? (busy ? "salvando" : "alterações pendentes") : plan.status : "";
  const firstPlannedPm = plan ? [...plan.blocos]
    .sort((left, right) => left.dia.localeCompare(right.dia) || left.inicio - right.inicio || left.ot.localeCompare(right.ot))
    .map((block) => plan.ordens.find((order) => orderKey(order) === block.ot))
    .find((order) => order && activityMode(order) === "pm") : undefined;
  const hasPlannedPm = Boolean(firstPlannedPm);
  const bmaSendSummary = useMemo(() => {
    if (!plan) return null;
    const orders = new Map(plan.ordens.map((order) => [orderKey(order), order]));
    const blocks = plan.blocos.filter((block) => {
      const order = orders.get(block.ot);
      return order && activityMode(order) === "pm";
    });
    const orderKeys = [...new Set(blocks.map((block) => block.ot))];
    const specialties = new Map<string, { code: string; name: string; orders: Set<string> }>();
    const people = new Map<string, { orders: Set<string>; hours: number }>();
    let hours = 0;
    let hh = 0;
    let multiLaborOrders = 0;

    for (const key of orderKeys) {
      const order = orders.get(key)!;
      const requirement = plan.requisitos[key];
      const allocated = blocks.filter((block) => block.ot === key);
      if (Math.max(requirement?.pessoas ?? 0, ...allocated.map((block) => block.executantes.length)) > 1) {
        multiLaborOrders += 1;
      }
      hours += allocated.reduce((sum, block) => sum + block.horas, 0);
      hh += allocated.reduce((sum, block) => sum + block.horas * block.executantes.length, 0);

      const rows = orderSpecialties(order, requirement);
      const codes = [...new Set(rows.map((row) => row.code).filter(Boolean))];
      for (const code of codes.length ? codes : ["indefinida"]) {
        const label = specialtyOptions.find(([specialtyCode]) => specialtyCode === code)?.[1]
          ?? (code === "indefinida" ? "Sem especialidade" : `Especialidade ${code}`);
        const suffix = ` (${code})`;
        const name = code !== "indefinida" && label.endsWith(suffix)
          ? label.slice(0, -suffix.length) : label;
        const specialty = specialties.get(code) ?? { code, name, orders: new Set<string>() };
        specialty.orders.add(key);
        specialties.set(code, specialty);
      }
    }

    for (const block of blocks) {
      for (const personId of block.executantes) {
        const person = people.get(personId) ?? { orders: new Set<string>(), hours: 0 };
        person.orders.add(block.ot);
        person.hours += block.horas;
        people.set(personId, person);
      }
    }

    return {
      orderCount: orderKeys.length,
      multiLaborOrders,
      hours,
      hh,
      specialties: [...specialties.values()].sort((left, right) => left.name.localeCompare(right.name)),
      people: [...people].map(([id, summary]) => ({
        id,
        name: plan.pessoas.find((person) => person.id === id)?.nome ?? id,
        orderCount: summary.orders.size,
        hours: summary.hours,
      })).sort((left, right) => left.name.localeCompare(right.name)),
    };
  }, [plan, specialtyOptions]);
  const hasAnyAllocation = Boolean(plan?.blocos.length);
  const scheduledPersonIds = [...new Set(plan?.blocos.flatMap((block) => block.executantes) ?? [])];
  const pdfPeople = plan?.pessoas ?? [];
  const filteredPdfPeople = pdfPeople.filter((person) =>
    `${person.nome} ${person.funcao_descricao} ${person.matricula}`.toLocaleLowerCase("pt-BR")
      .includes(pdfPeopleSearch.trim().toLocaleLowerCase("pt-BR")));
  const availableDatabaseOrders = useMemo(() => {
    if (!plan) return [];
    const currentOrders = new Set(plan.ordens.map(orderKey));
    return databaseOrders.filter((order) => {
      const key = orderKey(order);
      const status = order.status.trim().toUpperCase();
      const workType = cellText(order, "worktype").trim().toUpperCase();
      const title = cellText(order, "description").trim();
      const isPreventivePm = ["I", "S"].includes(workType) && /^PM/i.test(title);
      const deferredHere = Boolean(plan.requisitos[key]?.na_nuvem);
      return isPreventivePm && (status === "WSCH" || status === "PREPARED" || status === "WFSCH")
        && (!currentOrders.has(key) || deferredHere)
        && (status !== "WFSCH" || deferredHere)
        && normalize(`${order.wonum} ${title} ${workType} ${status}`).includes(normalize(databaseOrderSearch));
    });
  }, [databaseOrderSearch, databaseOrders, plan]);

  function clearFilters() {
    setSearch(""); setSpecialtyFilter(""); setCategoryFilter(""); setExecutantFilter(null); setLimit(GALLERY_PAGE_SIZE);
    setDraftSearch(""); setDraftSpecialtyFilter(""); setDraftCategoryFilter(""); setDraftExecutantFilter(null);
  }
  function openOrderFilters() {
    setDraftSearch(search); setDraftSpecialtyFilter(specialtyFilter); setDraftCategoryFilter(categoryFilter);
    setOrderFilterDialogOpen(true);
  }
  function applyOrderFilters() {
    setSearch(draftSearch); setSpecialtyFilter(draftSpecialtyFilter); setCategoryFilter(draftCategoryFilter);
    setLimit(GALLERY_PAGE_SIZE); setOrderFilterDialogOpen(false);
  }
  function openExecutantFilters() {
    setDraftExecutantFilter(executantFilter === null ? null : [...executantFilter]);
    setExecutantFilterDialogOpen(true);
  }
  function openAssignmentList() {
    if (!plan) return;
    setAssignmentListSearch("");
    setAssignmentTypeFilter("all");
    setAssignmentSpecialtyFilter("");
    setAssignmentSelections(Object.fromEntries(plan.ordens.map((order) => {
      const key = orderKey(order);
      return [key, [...new Set(plan.blocos.filter((block) => block.ot === key).flatMap((block) => block.executantes))]];
    })));
    setAssignmentListOpen(true);
  }
  function applyExecutantFilters() {
    setExecutantFilter(draftExecutantFilter); setExecutantFilterDialogOpen(false);
  }

  function edit(next: WorkPlan) {
    editVersion.current += 1;
    unsavedPlan.current = next;
    setPlan(next); setDirty(true); setPdfReady(false); setWorkflowStep(3); setMessage(""); setError("");
  }
  function markOrders(keys: string[], checked: boolean) {
    if (!plan) return;
    const requirements = { ...plan.requisitos };
    for (const key of keys) requirements[key] = { ...requirements[key], selecionada: checked };
    edit({ ...plan, requisitos: requirements });
  }
  function assignBatch(person: string, keys = checked, fromDay = plan?.inicio, exactDay = false,
    crewSelection?: string[], replaceExisting = false) {
    if (!plan || !keys.length) { setError("Marque ao menos uma OT para distribuir."); return; }
    const assignmentKeys = [...new Set(keys)];
    const previousAllocated = new Map(assignmentKeys.map((key) => [key, allocatedDuration(plan, key)]));
    const basePlan = replaceExisting ? {
      ...plan,
      blocos: plan.blocos.filter((block) => !assignmentKeys.includes(block.ot)),
      posicionamentos: (plan.posicionamentos ?? []).filter((placement) => !assignmentKeys.includes(placement.ot)),
      horas_extras: (plan.horas_extras ?? []).filter((extra) => !assignmentKeys.includes(extra.ot)),
    } : plan;
    if (exactDay && fromDay) {
      if (fromDay < plan.inicio || fromDay > plan.fim) { setError("Dia fora do horizonte do planejamento."); return; }
      const dateError = assignmentKeys.map((key) => {
        const order = plan.ordens.find((item) => orderKey(item) === key);
        return order && activityDateConstraintError(order, fromDay);
      }).find(Boolean);
      if (dateError) { setError(dateError); return; }
    }
    const prepared = assignmentKeys.reduce((current, key) => prepareDraggedOrder(current, key), basePlan);
    const multiPersonKey = assignmentKeys.find((key) => (prepared.requisitos[key]?.pessoas ?? 0) > 1);
    if (!crewSelection && multiPersonKey) {
      if (assignmentKeys.length > 1) {
        setError("Para escolher a equipe de uma atividade com várias pessoas, arraste uma OT por vez.");
        return;
      }
      setCrewChoice({ key: multiPersonKey, person, day: fromDay ?? plan.inicio, exactDay, replaceExisting });
      setCrewChoiceSelection([person]);
      setCrewChoiceError("");
      return;
    }
    const result = distributeBatch(prepared, assignmentKeys, person, fromDay, exactDay, crewSelection);
    const dateWarnings = [...new Set(result.blocos.filter((block) => assignmentKeys.includes(block.ot)).map((block) => {
      const order = plan.ordens.find((item) => orderKey(item) === block.ot);
      return order && activityDateWarning(order, block.dia);
    }).filter((warning): warning is string => !!warning))];
    result.mensagens.push(...dateWarnings);
    const nextAllocation = { ...prepared, blocos: result.blocos };
    const startsAfterSelectedDay = replaceExisting && !exactDay && fromDay && assignmentKeys.find((key) => {
      const firstBlock = result.blocos.filter((block) => block.ot === key)
        .sort((left, right) => left.dia.localeCompare(right.dia) || left.inicio - right.inicio)[0];
      return firstBlock && firstBlock.dia !== fromDay;
    });
    if (startsAfterSelectedDay) {
      const order = plan.ordens.find((item) => orderKey(item) === startsAfterSelectedDay);
      setSuggestions(result.mensagens);
      setError(`${order?.wonum ?? startsAfterSelectedDay}: não há capacidade no dia escolhido. A programação anterior foi mantida.`);
      return;
    }
    const reducedKey = replaceExisting && assignmentKeys.find((key) =>
      allocatedDuration(nextAllocation, key) + 1e-6 < (previousAllocated.get(key) ?? 0));
    if (reducedKey) {
      const order = plan.ordens.find((item) => orderKey(item) === reducedKey);
      setSuggestions(result.mensagens);
      setError(`${order?.wonum ?? reducedKey}: a alteração não foi aplicada porque a nova data/equipe não comporta as horas já alocadas.`);
      return;
    }
    const added = result.blocos.length - basePlan.blocos.length;
    const requirements = { ...prepared.requisitos };
    if (exactDay) for (const key of assignmentKeys) requirements[key] = { ...requirements[key], selecionada: true };
    const snapshot = { ...prepared, requisitos: requirements, blocos: result.blocos };
    const placements = (prepared.posicionamentos ?? []).filter((placement) => !assignmentKeys.includes(placement.ot));
    const plannedWonums = assignmentKeys.flatMap((key) => {
      const order = plan.ordens.find((item) => orderKey(item) === key);
      return order && result.blocos.some((block) => block.ot === key) ? [order.wonum] : [];
    });
    for (const key of assignmentKeys) {
      if ((exactDay || replaceExisting) && pendingActivity(snapshot, key))
        placements.push({ ot: key, executante: person, dia: fromDay ?? plan.inicio });
    }
    const next = { ...snapshot, posicionamentos: placements };
    edit(next); setSuggestions(result.mensagens);
    if (!added && result.mensagens.length) {
      if (exactDay && placements.some((placement) => assignmentKeys.includes(placement.ot)))
        setMessage("OT posicionada no dia escolhido. Revise duração e equipe; a especialidade é apenas informativa.");
      else setError(result.mensagens.join(" "));
    } else {
      const orderLabel = plannedWonums.length === 1
        ? `OT ${plannedWonums[0]} planejada`
        : `OTs ${plannedWonums.join(", ")} planejadas`;
      setMessage(added
        ? `${orderLabel} com dados do BMA e padrões locais nos campos ausentes. Clique no bloco${plannedWonums.length === 1 ? "" : "s"} para revisar horas, equipe ou especialidade.`
        : "Nenhuma nova atividade foi alocada.");
    }
  }
  function assignListSelections() {
    if (!plan) return;
    const rows = Object.entries(assignmentSelections).filter(([, selectedPeople]) => selectedPeople.length > 0);
    if (!rows.length) { setError("Selecione a mão de obra em pelo menos uma OT."); return; }
    let next = plan;
    let assignedCount = 0;
    const messages: string[] = [];
    for (const [key, selectedPeople] of rows) {
      const prepared = prepareDraggedOrder(next, key);
      const order = prepared.ordens.find((item) => orderKey(item) === key);
      const requirement = prepared.requisitos[key];
      if (!order || !requirement?.duracao || !requirement.pessoas) {
        messages.push(`${order?.wonum ?? key}: informe duração e quantidade de pessoas na preparação.`);
        continue;
      }
      if (new Set(selectedPeople).size !== requirement.pessoas) {
        messages.push(`${order.wonum}: selecione exatamente ${requirement.pessoas} executante(s).`);
        continue;
      }
      const selectedDate = assignmentDates[key];
      const selectedShift = ASSIGNMENT_SHIFTS.find((shift) => shift.id === assignmentShifts[key]);
      if (!selectedDate || !selectedShift) {
        messages.push(`${order.wonum}: escolha uma data e um turno disponível.`);
        continue;
      }
      const eligibleDays = [...new Set(prepared.pessoas.flatMap((person) => person.dias))].sort().filter((date) =>
        date >= selectedDate && date <= prepared.fim && weekStart(date) === weekStart(selectedDate)
        && selectedPeople.every((personId) => {
          const person = prepared.pessoas.find((item) => item.id === personId);
          return !!person && availableDay(prepared, personId, date)
            && personCanWorkShift(person, date, prepared, assignmentCalendar, selectedShift);
        }));
      if (!eligibleDays.includes(selectedDate)) {
        messages.push(`${order.wonum}: a equipe não está disponível nesse turno e data.`);
        continue;
      }
      const before = allocatedDuration(prepared, key);
      const distributed = distributeBatch(prepared, [key], selectedPeople[0], selectedDate, false,
        selectedPeople, selectedShift.start, eligibleDays);
      next = { ...prepared, blocos: distributed.blocos };
      if (allocatedDuration(next, key) > before) assignedCount++;
      messages.push(...distributed.mensagens);
    }
    if (assignedCount) {
      edit(next);
      setAssignmentListOpen(false);
      setAssignmentSelections({});
      setAssignmentDates({});
      setAssignmentShifts({});
      setAssignmentPeopleOpenOt("");
      setMessage(`Mão de obra atribuída a ${assignedCount} OT(s) no rascunho do cronograma.`);
    }
    setError(messages.join(" "));
  }
  function crewChoiceAvailable(personId: string): boolean {
    if (!plan || !crewChoice) return false;
    if (crewChoice.exactDay) return availableDay(plan, personId, crewChoice.day);
    const person = plan.pessoas.find((item) => item.id === personId);
    const order = plan.ordens.find((item) => orderKey(item) === crewChoice.key);
    return !!person && !!order && person.dias.some((day) => day >= crewChoice.day && day >= plan.inicio
      && day <= plan.fim && weekStart(day) === weekStart(crewChoice.day)
      && !activityDateConstraintError(order, day) && availableDay(plan, personId, day));
  }
  function confirmCrewChoice() {
    if (!plan || !crewChoice) return;
    const required = plan.requisitos[crewChoice.key]?.pessoas ?? 0;
    if (crewChoiceSelection.length !== required) {
      setCrewChoiceError(`Selecione exatamente ${required} executantes.`);
      return;
    }
    if (!crewChoiceSelection.includes(crewChoice.person)) {
      setCrewChoiceError("A equipe deve incluir o executante da célula onde a OT foi solta.");
      return;
    }
    if (crewChoiceSelection.some((personId) => !crewChoiceAvailable(personId))) {
      setCrewChoiceError("Todos os selecionados precisam ter disponibilidade no dia ou na semana da atividade.");
      return;
    }
    const choice = crewChoice;
    const crew = [...crewChoiceSelection];
    setCrewChoice(null); setCrewChoiceSelection([]); setCrewChoiceError("");
    assignBatch(choice.person, [choice.key], choice.day, choice.exactDay, crew, choice.replaceExisting);
  }
  function editRequirement(patch: Partial<Requirement>) {
    if (plan && requirement) edit({ ...plan, requisitos: { ...plan.requisitos, [selected]: { ...requirement, ...patch } } });
  }
  function selectOrder(key: string) {
    setSelected(key); setBlockId(""); setMembers([]); setHours("");
  }
  function openEditor(key: string) {
    if (!plan) return;
    selectOrder(key);
    const placement = plan.posicionamentos?.find((p) => p.ot === key);
    const order = plan.ordens.find((o) => orderKey(o) === key);
    setDay(placement?.dia ?? plan.inicio);
    const req = plan.requisitos[key];
    const candidates = plan.pessoas;
    const preferred = placement ? [placement.executante] : [];
    setMembers([...preferred, ...candidates.map((p) => p.id).filter((p) => !preferred.includes(p))]
      .slice(0, req.pessoas ?? preferred.length));
    setEditorOpen(true);
    requestAnimationFrame(() => document.getElementById("activity-editor")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }
  function change(source: WorkPlan | null = plan, updateSpecialties = specialtiesRefreshed): PlanChange {
    if (!source) throw new Error("Planejamento não carregado.");
    return { revisao: source.revisao, requisitos: source.requisitos, blocos: source.blocos,
      indisponibilidades: source.indisponibilidades, motivo: "Atualização do planejamento", confirmar: false,
      preparador_id: source.preparador_id ?? null,
      atualizar_especialidades: updateSpecialties, posicionamentos: source.posicionamentos ?? [],
      horas_extras: source.horas_extras ?? [] };
  }
  async function save(source: WorkPlan | null = plan, confirm = false): Promise<WorkPlan | undefined> {
    if (saveInFlight.current) {
      const saved = await saveInFlight.current;
      if (unsavedPlan.current) return save(unsavedPlan.current, confirm);
      return saved;
    }
    if (!source) return;
    const sourceConflicts = conflictingBlocks(source);
    if (source.status === "confirmado" && sourceConflicts.size) { setError("Resolva os blocos vermelhos antes de alterar este planejamento."); return; }
    if (source.status === "confirmado" && source.posicionamentos?.length) {
      setError("Complete ou retire os cartões posicionados antes de salvar as alterações."); return;
    }
    const version = editVersion.current;
    setBusy(true); setError("");
    const operation = (async () => {
      try {
      const saved = await saveWorkPlan(source.id, { ...change(source), confirmar: confirm });
      if (version !== editVersion.current && unsavedPlan.current) {
        const latest = { ...unsavedPlan.current, revisao: saved.revisao };
        unsavedPlan.current = latest;
        setPlan(latest); setDirty(true);
        return saved;
      }
      unsavedPlan.current = null;
      setPlan(saved); setDirty(false);
      setSpecialtiesRefreshed(false);
      setMessage(`Alterações salvas na revisão ${saved.revisao}.`);
      if (confirm) {
        setWorkflowProgress(await getWorkflowProgress(saved.id));
        setWorkflowStep(4);
        void router.replace({ pathname: router.pathname, query: { ...router.query, fase: 4 } }, undefined, { shallow: true });
      }
      return saved;
      } catch (failure) { setError(describeError(failure)); return undefined; }
      finally { setBusy(false); }
    })();
    saveInFlight.current = operation;
    try { return await operation; }
    finally { if (saveInFlight.current === operation) saveInFlight.current = null; }
  }
  async function confirmPlanning() {
    if (!plan) return;
    const materialized = materializePositionedOrders(plan);
    if (materialized.plan !== plan) edit(materialized.plan);
    if (materialized.messages.length) {
      if (materialized.plan !== plan && !await save(materialized.plan)) return;
      setError(`Não foi possível confirmar todas as OTs posicionadas. ${materialized.messages.join(" ")}`);
      return;
    }
    await save(materialized.plan, true);
  }
  useEffect(() => {
    if (!dirty || !plan || busy) return;
    const timer = window.setTimeout(() => { void save(plan); }, 800);
    return () => window.clearTimeout(timer);
  }, [dirty, plan, busy]);
  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);
  async function addSelectedDatabaseOrders() {
    if (!plan || !selectedDatabaseOrders.length) return;
    const selectedCount = selectedDatabaseOrders.length;
    setBusy(true); setError(""); setOrdersError("");
    try {
      const updated = await addOrdersToPlan(plan.id, plan.revisao, selectedDatabaseOrders);
      setPlan(updated); setDirty(false); setSpecialtiesRefreshed(false);
      setSelected(""); setOrdersDialogOpen(false);
      setMessage(`${selectedCount} OT(s) adicionada(s) da carteira do banco. Revise os cards e salve as próximas alterações.`);
    } catch (failure) {
      setOrdersError(describeError(failure));
    } finally { setBusy(false); }
  }
  async function refreshOrdersFromBma() {
    if (!plan || busy || dirty) return;
    setBusy(true); setRefreshingOrders(true); setError("");
    try {
      const { job_id } = await sincronizarOrdensTrabalho(plan.setores);
      let run = await obterSincronizacao(job_id);
      while (["queued", "running", "saving"].includes(run.status)) {
        setMessage(run.mensagem);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        run = await obterSincronizacao(job_id);
      }
      if (run.status !== "completed") throw new Error(run.erro || run.mensagem || "Falha ao atualizar OTs no BMA.");
      const refreshed = await refreshPlanOrders(plan.id, plan.revisao);
      setPlan(refreshed.plano); setDirty(false); setSpecialtiesRefreshed(false);
      setMessage(`Consulta BMA concluída: ${run.ots_salvas} OT(s) no banco; ${refreshed.atualizadas} OT(s) atualizadas neste cronograma.`);
    } catch (failure) { setError(describeError(failure)); }
    finally { setBusy(false); setRefreshingOrders(false); }
  }
  async function suggest() {
    if (!plan) return;
    setBusy(true); setError("");
    try {
      const refreshed = await refreshPlanSpecialties(plan.id, change(plan));
      const source = refreshed.plano;
      setSpecialtiesRefreshed(true);
      const pendingPm = source.ordens.filter((order) => activityMode(order) === "pm"
      && !hasExistingPlanningInfo(order)
      && pendingActivity(source, orderKey(order))
      && !source.posicionamentos?.some((placement) => placement.ot === orderKey(order)));
      const explicitlySelected = pendingPm.filter((order) => source.requisitos[orderKey(order)].selecionada);
    const keys = (explicitlySelected.length ? explicitlySelected : pendingPm).map(orderKey);
      if (!keys.length) { setPlan(source); setError("Não há PMs pendentes para sugerir neste planejamento."); return; }
      const result = await suggestWorkPlan(plan.id, "pm", change(source, true), keys);
      const next = { ...source, blocos: result.blocos };
      edit({ ...next, posicionamentos: source.posicionamentos?.filter((p) => pendingActivity(next, p.ot)) }); setSuggestions(result.mensagens);
      const added = result.blocos.length - source.blocos.length;
      setMessage(added
        ? `Sugestão automática: ${added} bloco(s) distribuído(s) em ${keys.length} PM(s), respeitando disponibilidade, janela de execução e equilíbrio de carga. Especialidade é apenas informativa. Revise e salve; alocações existentes foram preservadas.`
        : "Nenhum bloco foi criado. Consulte as pendências abaixo; duração, quantidade e janela foram atualizadas para este planejamento.");
    } catch (failure) { setError(describeError(failure)); } finally { setBusy(false); }
  }
  function beginPointer(event: PointerEvent<HTMLElement>, payload: DragPayload) {
    if (busy || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    suppressCardClick.current = false;
    activeDraggedOrder.current = payload.lote?.[0] ?? payload.ot;
    handleDrag.current = { payload, x: event.clientX, y: event.clientY,
      startX: event.clientX, startY: event.clientY, moved: false };
  }
  function movePointer(event: PointerEvent<HTMLElement>) {
    const moving = handleDrag.current;
    if (!moving) return;
    moving.x = event.clientX; moving.y = event.clientY;
    if (Math.hypot(moving.x - moving.startX, moving.y - moving.startY) > 5) {
      moving.moved = true; suppressCardClick.current = true; setHandleDragging(true);
      setDraggedOrderKey(moving.payload.lote?.[0] ?? moving.payload.ot);
    }
  }
  function cancelPointer() {
    handleDrag.current = null; activeDraggedOrder.current = ""; setDraggedOrderKey(""); setHandleDragging(false); clearDropTarget(); setInsertionTarget("");
  }
  function finishPointer(event: PointerEvent<HTMLElement>) {
    const moving = handleDrag.current;
    cancelPointer();
    if (!moving?.moved || !plan) return;
    event.preventDefault(); event.stopPropagation();
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const target = element?.closest<HTMLElement>("[data-person]");
    if (!target?.dataset.person) { setError("Solte em um cartão ou quadrado do cronograma."); return; }
    try {
      const payload = moving.payload, person = target.dataset.person;
      if (payload.bloco) {
        const original = plan.blocos.find((b) => b.id === payload.bloco);
        const before = element?.closest<HTMLElement>("[data-schedule-block]")?.dataset.scheduleBlock;
        edit({ ...plan, blocos: resequenceWeek(plan, payload.bloco, payload.origem ?? person, person,
          target.dataset.day ?? original?.dia ?? plan.inicio, before) });
        setMessage("Sequência reprogramada na mesma semana. Duração e equipe preservadas; confira os novos dias e salve a revisão.");
      } else {
        if (!target.dataset.day) { setError("Solte a OT em uma célula do cronograma com dia definido."); return; }
        selectOrder(payload.ot);
        assignBatch(person, payload.lote ?? [payload.ot], target.dataset.day, true);
      }
    } catch (failure) { setError(describeError(failure)); }
  }
  function drag(event: DragEvent, payload: DragPayload) {
    const batch = payload.lote ?? (!payload.bloco && checked.includes(payload.ot) ? checked : undefined);
    activeDraggedOrder.current = batch?.[0] ?? payload.ot;
    setDraggedOrderKey(activeDraggedOrder.current);
    event.dataTransfer.setData("application/x-pcm", JSON.stringify({ ...payload, lote: batch }));
    event.dataTransfer.effectAllowed = payload.bloco ? "move" : "copy";
  }
  function drop(event: DragEvent, targetDay: string | undefined, person: string, beforeBlockId?: string) {
    event.preventDefault(); event.stopPropagation();
    activeDraggedOrder.current = ""; setDraggedOrderKey("");
    clearDropTarget(); setInsertionTarget("");
    if (!plan || busy) return;
    try {
      const payload: unknown = JSON.parse(event.dataTransfer.getData("application/x-pcm"));
      if (!payload || typeof payload !== "object" || !("ot" in payload) || typeof payload.ot !== "string") throw new Error("Arraste uma OT ou um bloco desta bancada.");
      const block = "bloco" in payload && typeof payload.bloco === "string" ? payload.bloco : undefined;
      const source = "origem" in payload && typeof payload.origem === "string" ? payload.origem : undefined;
      if (!block) {
        const keys = "lote" in payload && Array.isArray(payload.lote) && payload.lote.every((k): k is string => typeof k === "string") ? payload.lote : [payload.ot];
        if (!targetDay) { setError("Solte a OT em uma célula do cronograma com dia definido."); return; }
        selectOrder(payload.ot);
        assignBatch(person, keys, targetDay, true); return;
      }
      const original = plan.blocos.find((b) => b.id === block);
      const blocks = resequenceWeek(plan, block, source ?? person, person, targetDay ?? original?.dia ?? plan.inicio, beforeBlockId);
      edit({ ...plan, blocos: blocks }); selectOrder(payload.ot);
      const lateWarnings = [...new Set(blocks.filter((item) => item.ot === payload.ot).map((item) => {
        const order = plan.ordens.find((candidate) => orderKey(candidate) === item.ot);
        return order && activityDateWarning(order, item.dia);
      }).filter((warning): warning is string => !!warning))];
      setMessage(lateWarnings.length
        ? `Sequência reprogramada. ${lateWarnings.join(" ")}`
        : "Sequência reprogramada na mesma semana. Duração e equipe preservadas; confira os novos dias e salve a revisão.");
      if (lateWarnings.length) setError("Atenção: a sequência ficará após o prazo do BMA e será indicada como atraso.");
    } catch (failure) { setError(describeError(failure)); }
  }
  function manualBlock() {
    if (!plan || !selected) return;
    if (!blockId) {
      if (selectedPlacement) {
        assignBatch(selectedPlacement.executante, [selected], selectedPlacement.dia, true);
        setEditorOpen(false);
        return;
      }
      setEditorOpen(false);
      setMessage("Preparação mantida no rascunho. Arraste a OT para a célula do executante e do dia desejados no cronograma.");
      return;
    }
    const duration = Number(hours);
    if (!hours || !Number.isFinite(duration) || duration <= 0 || duration > 1000 || !day || !members.length) {
      setError("Informe dia, horas positivas (até 1000) e executantes."); return;
    }
    const block: Allocation = { id: blockId || crypto.randomUUID(), ot: selected, dia: day,
      inicio: 0, horas: duration, executantes: members };
    const related = plan.blocos.filter((b) => b.ot === selected && b.id !== blockId);
    const nextRequirement = { ...plan.requisitos[selected], pessoas: members.length };
    if (related.some((b) => weekStart(b.dia) !== weekStart(day))) {
      setError("Mantenha todos os blocos da OT na mesma semana."); return;
    }
    if (members.some((member) => ![day, ...related.map((b) => b.dia)].every((scheduledDay) => availableDay(plan, member, scheduledDay)))) {
      setError("A equipe precisa estar disponível em todos os dias da OT."); return;
    }
    const order = plan.ordens.find((item) => orderKey(item) === selected);
    const dateWarning = order ? activityDateWarning(order, day) : null;
    const next = { ...plan, blocos: [...plan.blocos.filter((b) => b.id !== blockId)
      .map((item) => item.ot === selected ? { ...item, executantes: members } : item), block],
      requisitos: { ...plan.requisitos, [selected]: nextRequirement } };
    edit({ ...next, posicionamentos: pendingActivity(next, selected) ? plan.posicionamentos : plan.posicionamentos?.filter((p) => p.ot !== selected) });
    setBlockId(""); setMembers([]); setHours("");
    setEditorOpen(false);
      setMessage("Atividade incluída no dia. Salve as alterações para registrar este rascunho.");
    const finalPlan = { ...next, posicionamentos: pendingActivity(next, selected) ? plan.posicionamentos : plan.posicionamentos?.filter((p) => p.ot !== selected) };
    setPlan(finalPlan);
    if (dateWarning) { setError(dateWarning); setMessage("Atividade alocada após o prazo do BMA; revise o atraso antes de enviar."); }
  }
  function postpone(key: string, confirmRemoval = true) {
    if (!plan) return;
    if (confirmRemoval && !window.confirm("Retirar todos os blocos desta OT? Ela voltará à carteira não alocada; registre o motivo na preparação e na revisão.")) return;
    edit({ ...plan, blocos: plan.blocos.filter((b) => b.ot !== key), posicionamentos: plan.posicionamentos?.filter((p) => p.ot !== key) });
    if (!confirmRemoval) setMessage(`${plan.ordens.find((order) => orderKey(order) === key)?.wonum ?? key} voltou à galeria de atividades.`);
  }
  function createPdf() {
    if (!plan) return;
    setSelectedPdfPeople(pdfPeople[0] ? [pdfPeople[0].id] : []);
    setPdfPeopleSearch("");
    setPdfZipConfirmOpen(false);
    setPdfDialogOpen(true);
  }
  async function downloadPdf(executante?: string) {
    if (!plan) return;
    setBusy(true); setError("");
    try {
      if (executante) {
        const personName = plan.pessoas.find((person) => person.id === executante)?.nome ?? "Integrante";
        await downloadPersonSchedule(plan.id, plan.revisao, executante, personName, change(plan), plan.inicio, plan.fim);
        setPdfDialogOpen(false);
        setMessage(`PDF individual de ${personName} baixado sem salvar ou avançar o planejamento.`);
        return;
      }
      let saved = plan;
      if (dirty) {
        saved = await saveWorkPlan(plan.id, change(plan));
        setPlan(saved); setDirty(false);
      }
      await downloadSchedule(saved.id, saved.revisao, saved.inicio, saved.fim);
      clearFilters();
      setPdfReady(true);
      setWorkflowProgress(await getWorkflowProgress(saved.id));
      navigateWorkflow(4);
      setPdfDialogOpen(false);
      setMessage("PDF geral da revisão baixado, com todas as atividades programadas.");
    } catch (failure) { setError(describeError(failure)); } finally { setBusy(false); }
  }
  async function downloadSelectedPdfsZip() {
    if (!plan || !selectedPdfPeople.length || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await downloadPersonSchedulesZip(plan.id, plan.revisao, selectedPdfPeople, change(plan), plan.inicio, plan.fim);
      setPdfZipConfirmOpen(false);
      setPdfDialogOpen(false);
      setMessage(`Arquivo ZIP com ${selectedPdfPeople.length} cronogramas individuais baixado sem salvar ou avançar o planejamento.`);
    } catch (failure) { setError(describeError(failure)); } finally { setBusy(false); }
  }
  async function publishPlanningToSharePoint(executantes?: string[], completesWorkflow = true) {
    if (!plan || busy || !hasAnyAllocation) return;
    if (dirty) { setError("Salve a revisão atual antes de abrir o SharePoint."); return; }
    const scheduledPeople = new Set(scheduledPersonIds);
    const recipients = [...new Set(executantes ?? scheduledPersonIds)].filter((personId) => scheduledPeople.has(personId));
    if (!recipients.length) { setError("Selecione ao menos um executante com atividades programadas."); return; }
    setBusy(true); setError(""); setMessage("");
    sharePointCompletesWorkflow.current = completesWorkflow;
    try {
      const { monitor_id } = await publishScheduleToSharePoint(
        plan.id, plan.revisao, recipients, change(plan),
      );
      sharePointCompletionHandled.current = "";
      setBmaMonitor({
        monitor_id, status: "starting", mode: "sharepoint_publish",
        message: "Preparando publicação dos cronogramas...", fields: [], progress: 0,
        stage: "starting", queue_total: recipients.length + 1, processadas: 0,
      });
      setBmaMonitorId(monitor_id);
    } catch (failure) {
      sharePointCompletesWorkflow.current = true;
      setError(describeError(failure));
    } finally { setBusy(false); }
  }
  function requestSelectedPdfExport() {
    if (selectedPdfPeople.length > 1) setPdfZipConfirmOpen(true);
    else if (selectedPdfPeople[0]) void downloadPdf(selectedPdfPeople[0]);
  }
  async function startPlanningSend(sourcePlan: WorkPlan) {
    if (!workflowProgress?.completed[2] || dirty) { setError("Confirme a distribuição e salve a revisão atual antes de continuar."); return; }
    navigateWorkflow(5);
    setBmaSendFinished(false);
    setBusy(true); setError(""); setBmaMonitorError("");
    try {
      let saved = sourcePlan;
      if (dirty) {
        saved = await saveWorkPlan(sourcePlan.id, change(sourcePlan));
        setPlan(saved); setDirty(false);
      }
      const { monitor_id, total } = await sendPlanningToBmaReader(saved.id);
      setBmaMonitor({ monitor_id, status: "starting", mode: "planning_send", message: "Abrindo BMA...",
        fields: [], stage: "starting", progress: 0, queue_total: total, current_order_index: 0,
        current_wonum: null, completed_wonums: [], failed_wonum: null, opened_wonum: null,
        processadas: 0, planejadas: 0, pendentes: 0, com_erro: 0, encerradas: 0, interrompidas: 0,
        resultados: [] });
      setBmaMonitorId(monitor_id);
    } catch (failure) { setError(describeError(failure)); } finally { setBusy(false); }
  }
  async function sendPlanningToBma() {
    if (!plan || !firstPlannedPm) return;
    if (!window.confirm("Antes de enviar, vou conferir as quantidades de executantes coletadas na Preparação. O envio só começa depois dessa revisão.")) return;
    const understaffed = underAllocatedPreparationOrders(plan);
    if (understaffed.length) {
      setPreflightPending(true);
      setLaborHelperModalOt(understaffed[0].order.wonum);
      setMessage(`${understaffed.length} OT(s) precisam de mais executantes segundo a Preparação coletada. Complete a equipe para iniciar o envio.`);
      return;
    }
    await startPlanningSend(plan);
  }
  async function saveBmaLaborHelper(result: BmaPlanningResult, personId: string) {
    const order = plan?.ordens.find((item) => item.wonum === result.numero_ot);
    if (!order) { setBmaMonitorError("A OT não está mais na carteira deste planejamento."); return; }
    await saveLaborHelper(order, personId, result.requisitos_mao_de_obra ?? preparationRequirements(order));
  }
  async function saveLaborHelper(
    order: WorkPlan["ordens"][number], personId: string, requirements: ReturnType<typeof preparationRequirements>,
  ) {
    if (!plan) return;
    const key = orderKey(order);
    const candidate = laborHelperCandidates(plan, key, requirements)
      .find((item) => item.person.id === personId);
    if (!candidate) { setBmaMonitorError("O executante não está mais disponível para todas as datas da OT."); return; }
    const overtimeHours = Number(laborOvertimeHours[order.wonum] ?? candidate.overtimeMinimum);
    setBusy(true); setBmaMonitorError("");
    try {
      const next = addLaborHelper(plan, key, personId, overtimeHours, requirements);
      const saved = await saveWorkPlan(plan.id, change(next));
      setPlan(saved); setDirty(false); setSpecialtiesRefreshed(false);
      setLaborHelperSelections((current) => { const updated = { ...current }; delete updated[order.wonum]; return updated; });
      setLaborOvertimeHours((current) => { const updated = { ...current }; delete updated[order.wonum]; return updated; });
      if (preflightPending) {
        const remaining = underAllocatedPreparationOrders(saved);
        if (remaining.length) {
          setLaborHelperModalOt(remaining[0].order.wonum);
          setMessage(`${order.wonum}: executante adicionado. Ainda faltam pessoas em ${remaining.length} OT(s).`);
        } else {
          setLaborHelperModalOt("");
          setPreflightPending(false);
          setMessage("Equipe completa conforme a Preparação. Iniciando o envio ao BMA.");
          await startPlanningSend(saved);
        }
      } else {
        setLaborHelperModalOt("");
        setMessage(`${order.wonum}: equipe ampliada e salva. A OT será revalidada ao fim da fila.`);
      }
    } catch (failure) { setBmaMonitorError(describeError(failure)); } finally { setBusy(false); }
  }
  async function returnBmaOrderToPortfolio(result: BmaPlanningResult) {
    if (!plan) return;
    const order = plan.ordens.find((item) => item.wonum === result.numero_ot);
    if (!order) { setBmaMonitorError("A OT não está mais na carteira deste planejamento."); return; }
    setBusy(true); setBmaMonitorError("");
    try {
      const saved = await saveWorkPlan(plan.id, change(returnOrderToPortfolio(plan, orderKey(order))));
      setPlan(saved); setDirty(false); setSpecialtiesRefreshed(false);
      setMessage(`${result.numero_ot} voltou à carteira. Nenhuma alteração foi enviada ao BMA.`);
    } catch (failure) { setBmaMonitorError(describeError(failure)); } finally { setBusy(false); }
  }
  async function retryPendingBmaOrders() {
    if (!plan || busy || bmaMonitor?.status !== "completed") return;
    setBusy(true); setBmaMonitorError(""); setBmaSendFinished(false);
    try {
      let saved = plan;
      if (dirty) {
        saved = await saveWorkPlan(plan.id, change(plan));
        setPlan(saved); setDirty(false);
      }
      const understaffed = underAllocatedPreparationOrders(saved);
      if (understaffed.length) {
        setPreflightPending(true);
        setLaborHelperModalOt(understaffed[0].order.wonum);
        setMessage(`${understaffed.length} OT(s) ainda precisam de executantes antes da revalidação.`);
        return;
      }
      await startPlanningSend(saved);
    } catch (failure) { setBmaMonitorError(describeError(failure)); } finally { setBusy(false); }
  }
  async function importScheduleFromBma(skipConfirmation = false) {
    if (!plan || plan.status !== "rascunho" || dirty || busy || bmaMonitorId) return;
    if (!skipConfirmation && !window.confirm(`Ler as OTs programadas no BMA entre ${formatPlanningDate(plan.inicio)} e ${formatPlanningDate(plan.fim)} e importar no cronograma local? Esta operação não grava alterações no BMA.`)) return;
    setBusy(true); setError(""); setMessage(""); setBmaMonitorError("");
    try {
      const { monitor_id, total } = await importPlanningFromBma(plan.id);
      setBmaMonitor({ monitor_id, status: "starting", mode: "planning_import", inspection_only: true,
        message: `Lendo a programação do BMA para ${total} OT(s). Nenhuma alteração será gravada no BMA.`,
        fields: [], queue_total: total, processadas: 0, selected_wonums: [] });
      setBmaMonitorId(monitor_id);
    } catch (failure) {
      setBusy(false); setError(describeError(failure));
    }
  }
  const reverseImportStarted = useRef(false);
  useEffect(() => {
    if (router.query.importar_bma !== "1" || !plan || plan.status !== "rascunho" || dirty || busy || bmaMonitorId || reverseImportStarted.current) return;
    reverseImportStarted.current = true;
    const { importar_bma: _ignored, ...remainingQuery } = router.query;
    void router.replace({ pathname: router.pathname, query: remainingQuery }, undefined, { shallow: true });
    void importScheduleFromBma(true);
  }, [router.query.importar_bma, plan?.id, plan?.status, dirty, busy, bmaMonitorId]);

  async function applyBmaScheduleImport() {
    if (!plan || !bmaMonitorId || bmaMonitor?.mode !== "planning_import" || bmaMonitor.status !== "completed"
      || bmaMonitor.import_applied || busy) return;
    const readCount = bmaMonitor.processadas ?? bmaMonitor.resultados?.length ?? 0;
    if (!window.confirm(`Colocar no cronograma local as atribuições das ${readCount} OT(s) lidas, respeitando executantes e datas? Nenhuma alteração será gravada no BMA.`)) return;
    setBusy(true); setBmaMonitorError(""); setError("");
    try {
      const applied = await applyBmaPlanningImport(plan.id, bmaMonitorId);
      setBmaMonitor(applied);
      const refreshed = await getWorkPlan(id);
      setPlan(refreshed); setDirty(false); setSelected("");
      setMessage(applied.message);
    } catch (failure) {
      setBmaMonitorError(describeError(failure));
    } finally { setBusy(false); }
  }
  async function openInBma(wonum: string) {
    setError(""); setBmaMonitorError("");
    try {
      const { monitor_id } = await openOrderInBma(wonum);
      setBmaMonitor({ monitor_id, status: "starting", mode: "open_ot", message: "Abrindo BMA...", fields: [],
        stage: "starting", progress: 0, queue_total: 1, current_wonum: wonum });
      setBmaMonitorId(monitor_id);
    } catch (failure) { setError(describeError(failure)); }
  }
  async function stopBmaProgress() {
    try { setBmaMonitor(await stopBmaPageMonitor(bmaMonitorId)); }
    catch (failure) { setBmaMonitorError(describeError(failure)); }
  }
  async function downloadBmaResults() {
    if (!bmaMonitorId) return;
    try { await downloadBmaPlanningResults(bmaMonitorId); }
    catch (failure) { setBmaMonitorError(describeError(failure)); }
  }
  function closeBmaProgress() { setBmaMonitorId(""); setBmaMonitor(null); setBmaMonitorError(""); }

  const laborHelperModalResult = bmaMonitor?.resultados?.find((result) => result.numero_ot === laborHelperModalOt);
  const laborHelperModalOrder = plan?.ordens.find((order) => order.wonum === laborHelperModalOt);
  const laborHelperModalKey = laborHelperModalOrder ? orderKey(laborHelperModalOrder) : "";
  const laborHelperModalRequirements = laborHelperModalResult?.requisitos_mao_de_obra
    ?? (laborHelperModalOrder ? preparationRequirements(laborHelperModalOrder) : []);
  const laborHelperModalCandidates = plan && laborHelperModalKey
    ? laborHelperCandidates(plan, laborHelperModalKey, laborHelperModalRequirements)
    : [];
  const laborHelperModalSelectedId = laborHelperSelections[laborHelperModalOt] ?? laborHelperModalCandidates[0]?.person.id ?? "";
  const laborHelperModalCandidate = laborHelperModalCandidates.find((item) => item.person.id === laborHelperModalSelectedId);
  const laborHelperModalOvertimeText = laborOvertimeHours[laborHelperModalOt];
  const laborHelperModalOvertime = laborHelperModalOvertimeText === undefined
    ? laborHelperModalCandidate?.overtimeMinimum ?? 0 : Number(laborHelperModalOvertimeText);
  const laborHelperModalDates = plan?.blocos.filter((block) => block.ot === laborHelperModalKey)
    .map((block) => block.dia).filter((value, index, dates) => dates.indexOf(value) === index).sort() ?? [];
  const maxSpecialtyOrders = Math.max(1, ...(bmaSendSummary?.specialties.map((specialty) => specialty.orders.size) ?? []));
  const maxPersonHours = Math.max(1, ...(bmaSendSummary?.people.map((person) => person.hours) ?? []));
  const maxPersonOrders = Math.max(1, ...(bmaSendSummary?.people.map((person) => person.orderCount) ?? []));
  const averageHoursPerPerson = bmaSendSummary?.people.length
    ? bmaSendSummary.hh / bmaSendSummary.people.length : 0;
  const summaryCards = bmaSendSummary ? [
    { label: "Total de OTs", value: formatNumber(bmaSendSummary.orderCount), Icon: List },
    { label: "OTs com múltiplos executantes", value: formatNumber(bmaSendSummary.multiLaborOrders), Icon: UsersRound },
    { label: "Duração planejada", value: `${formatHours(bmaSendSummary.hours)} h`, Icon: Clock3 },
    { label: "Carga total (HH)", value: `${formatHours(bmaSendSummary.hh)} HH`, Icon: Gauge },
    { label: "Média por executante", value: `${formatHours(averageHoursPerPerson)} h`, Icon: UsersRound },
    { label: "Especialidades", value: formatNumber(bmaSendSummary.specialties.length), Icon: Wrench },
    { label: "Executantes", value: formatNumber(bmaSendSummary.people.length), Icon: UsersRound },
  ] : [];
  const bmaSendSummaryPanel = bmaSendSummary ? (
    <section className="pcm-panel space-y-4 p-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {summaryCards.map(({ label, value, Icon }) => <article key={label} className="flex min-w-0 items-center gap-2 rounded-[8px] border border-border bg-card p-2.5 shadow-sm">
          <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-primary/10 text-primary"><Icon size={16} aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="text-[10px] leading-4 text-muted-foreground">{label}</p>
            <p className="break-words text-sm font-bold tabular-nums text-foreground">{value}</p>
          </div>
        </article>)}
      </div>
      <p className="text-xs text-muted-foreground">Duração conta cada bloco uma vez; HH considera a quantidade de executantes de cada bloco.</p>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-[8px] border border-border bg-surface/60 p-3" aria-labelledby="bma-specialty-summary">
          <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id="bma-specialty-summary" className="flex items-center gap-2 text-sm font-bold text-foreground">
                <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-primary/10 text-primary"><Wrench size={17} aria-hidden="true" /></span>
                OTs por Especialidade
              </h3>
              <p className="mt-1 text-[11px] text-muted-foreground">Ordens distribuídas por especialidade.</p>
            </div>
            <div className="inline-flex shrink-0 rounded-[8px] border border-border bg-card p-0.5" role="group" aria-label="Métrica das barras por especialidade">
              <button type="button" aria-pressed={specialtyMetric === "quantity"} onClick={() => setSpecialtyMetric("quantity")}
                className={`rounded-[6px] px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${metricButtonClass(specialtyMetric === "quantity")}`}>Quantidade</button>
              <button type="button" aria-pressed={specialtyMetric === "percentage"} onClick={() => setSpecialtyMetric("percentage")}
                className={`rounded-[6px] px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${metricButtonClass(specialtyMetric === "percentage")}`}>Percentual</button>
            </div>
          </header>
          {bmaSendSummary.specialties.length ? <ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            {bmaSendSummary.specialties.map((specialty) => {
              const percent = bmaSendSummary.orderCount
                ? specialty.orders.size / bmaSendSummary.orderCount * 100 : 0;
              const progress = specialtyMetric === "quantity"
                ? specialty.orders.size / maxSpecialtyOrders * 100 : percent;
              const Icon = specialtyIcon(specialty.name);
              const code = specialty.code === "indefinida" ? "—" : specialty.code;
              return <li key={specialty.code} className="min-w-0">
                <article title={`${specialty.name} (${code}): ${specialty.orders.size} OTs, ${percent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% do total`}
                  className="h-full rounded-[8px] border border-border bg-card p-2.5 shadow-sm transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md motion-reduce:transition-none">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-primary/10 text-primary"><Icon size={16} aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-start justify-between gap-1.5">
                        <p className="min-w-0 break-words text-xs font-semibold leading-4 text-foreground">{specialty.name}</p>
                        <span className="shrink-0 rounded-[4px] bg-muted px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">{code}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span><strong className={`tabular-nums ${specialtyMetric === "quantity" ? "text-foreground" : "text-muted-foreground"}`}>{formatNumber(specialty.orders.size)}</strong> OTs</span>
                        <span><strong className={`tabular-nums ${specialtyMetric === "percentage" ? "text-foreground" : "text-muted-foreground"}`}>{percent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong> do total</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="meter"
                        aria-label={`Barra proporcional a ${specialtyMetric === "quantity" ? "quantidade de OTs" : "percentual do total"}`}
                        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
                        <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${progress}%` }} />
                      </div>
                    </div>
                  </div>
                </article>
              </li>;
            })}
          </ul> : <p className="rounded-[8px] border border-dashed border-border bg-card px-3 py-5 text-center text-sm text-muted-foreground">Sem especialidade informada nas OTs enviadas.</p>}
        </section>
        <section className="min-w-0 rounded-[8px] border border-border bg-surface/60 p-3" aria-labelledby="bma-people-summary">
          <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id="bma-people-summary" className="flex items-center gap-2 text-sm font-bold text-foreground">
                <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-primary/10 text-primary"><UsersRound size={17} aria-hidden="true" /></span>
                OTs e Carga por Mão de Obra
              </h3>
              <p className="mt-1 text-[11px] text-muted-foreground">Ordens e carga individual por executante.</p>
            </div>
            <div className="inline-flex shrink-0 rounded-[8px] border border-border bg-card p-0.5" role="group" aria-label="Métrica das barras por executante">
              <button type="button" aria-pressed={laborMetric === "hours"} onClick={() => setLaborMetric("hours")}
                className={`rounded-[6px] px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${metricButtonClass(laborMetric === "hours")}`}>Carga (h)</button>
              <button type="button" aria-pressed={laborMetric === "orders"} onClick={() => setLaborMetric("orders")}
                className={`rounded-[6px] px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${metricButtonClass(laborMetric === "orders")}`}>Quantidade (OTs)</button>
            </div>
          </header>
          {bmaSendSummary.people.length ? <ul className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
            {bmaSendSummary.people.map((person) => {
              const progress = laborMetric === "hours"
                ? person.hours / maxPersonHours * 100 : person.orderCount / maxPersonOrders * 100;
              return <li key={person.id}>
                <article title={`${person.name}: ${person.orderCount} OTs, ${formatHours(person.hours)} h de carga individual`}
                  className="rounded-[8px] border border-border bg-card px-2.5 py-2 shadow-sm transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md motion-reduce:transition-none">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{personInitials(person.name)}</span>
                    <p className="min-w-0 flex-1 break-words text-xs font-semibold leading-4 text-foreground">{person.name}</p>
                    <div className="flex shrink-0 items-center gap-3 text-right text-[10px] leading-4 text-muted-foreground">
                      <span><strong className="block text-xs tabular-nums text-foreground">{formatNumber(person.orderCount)}</strong>OTs</span>
                      <span><strong className="block text-xs tabular-nums text-foreground">{formatHours(person.hours)}</strong>h</span>
                    </div>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="meter"
                    aria-label={`Carga proporcional por ${laborMetric === "hours" ? "horas" : "quantidade de OTs"}`}
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
                    <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${progress}%` }} />
                  </div>
                </article>
              </li>;
            })}
          </ul> : <p className="rounded-[8px] border border-dashed border-border bg-card px-3 py-5 text-center text-sm text-muted-foreground">Nenhuma mão de obra atribuída às OTs preventivas.</p>}
        </section>
      </div>
    </section>
  ) : null;

  const renderScheduleCell = (person: WorkPlan["pessoas"][number], targetDay: string) => {
    if (!plan) return null;
    const dailyShift = personDailyShift(person, targetDay, plan, assignmentCalendar);
    const available = availableDay(plan, person.id, targetDay) && dailyShift !== "F" && dailyShift !== "X";
    const shiftId = dailyShift && dailyShift !== "F" && dailyShift !== "X" ? dailyShift : undefined;
    const shift = ASSIGNMENT_SHIFTS.find((item) => item.id === shiftId);
    const teamMember = plan.equipe.executantes.find((item) => item.orgid === person.orgid && item.matricula === person.matricula);
    const load = dayLoad(plan, person.id, targetDay);
    const shiftLabel = dailyShift === "ADM" ? "Administrativo" : dailyShift === "F" ? "Folga/Feriado"
      : dailyShift === "X" ? "Parada" : dailyShift === "A" || dailyShift === "B" || dailyShift === "C"
        ? teamMember?.jornada === "equipe" && teamMember.equipe != null ? `Equipe ${teamMember.equipe}` : `Turno ${dailyShift}`
        : "Jornada não definida";
    const dateStatus = highlightedOrder ? activityDateStatus(highlightedOrder, targetDay) : null;
    const pendingLoad = provisionalDayLoad(plan, person.id, targetDay), displayedLoad = load + pendingLoad;
    const overloaded = weeklyBalance(plan, person.id, targetDay).remaining < -1e-6;
    const dailyCapacity = available && shift ? 8 : 0;
    const dailyRemaining = Math.max(0, dailyCapacity - displayedLoad);
    const percentage = dailyCapacity ? displayedLoad / dailyCapacity * 100 : 0;
    const placements = (plan.posicionamentos ?? []).filter((placement) =>
      placement.executante === person.id && placement.dia === targetDay);
    const blocks = plan.blocos.filter((block) => block.dia === targetDay && block.executantes.includes(person.id));

    return <td key={`${person.id}:${targetDay}`} aria-label={`${person.nome} · ${formatPlanningDate(targetDay)}`}
      data-person={person.id} data-day={targetDay}
      onDragOver={(event) => { if (!busy && available) { event.preventDefault(); highlightDropTarget(person.id, targetDay); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearDropTarget(); }}
      onDrop={(event) => drop(event, targetDay, person.id)}
      title={`${!available ? "Indisponível para este executante" : dateStatus === "target" ? "Data-alvo desta OT" : dateStatus === "window" ? "Dentro da janela de execução desta OT" : dateStatus === "late" ? "Prazo BMA ultrapassado; é possível programar com aviso de atraso" : dateStatus === "outside" ? "Antes da data permitida pela OT" : "Dia disponível"}`}
      className={`min-h-[72px] min-w-[145px] rounded-[6px] border p-1.5 align-top ${dropTarget === `${person.id}:${targetDay}`
        ? dropTargetTone === "target" ? "border-success bg-success/20 ring-2 ring-success/40" : dropTargetTone === "late" ? "border-danger bg-danger/20 ring-2 ring-danger/50" : dropTargetTone === "outside" ? "border-danger bg-danger/20 ring-2 ring-danger/40" : "border-info bg-info/20 ring-2 ring-info/40"
        : !available ? "border-border bg-muted/40 opacity-70" : dateStatus === "late" ? "border-danger/60 bg-danger/10" : dateStatus === "outside" ? "border-danger/40 bg-danger/10" : dateStatus === "target" ? "border-success/50 bg-success/10" : dateStatus === "window" ? "border-info/30 bg-info/[.06]" : overloaded ? "border-danger/60 bg-danger/10" : "border-border bg-surface-elevated"}`}>
      <div className="mb-1 flex min-w-0 items-center justify-between gap-1">
        <span title={shift?.label ?? shiftLabel} className={`inline-flex h-4 min-w-4 items-center justify-center rounded px-1 text-[8px] font-bold ${dailyShift === "ADM" || dailyShift === "A" ? "bg-primary text-primary-foreground" : dailyShift === "B" ? "bg-warning/15 text-warning" : dailyShift === "C" ? "bg-success/15 text-success" : dailyShift === "F" ? "bg-muted text-muted-foreground" : dailyShift === "X" ? "bg-danger/15 text-danger" : "bg-muted text-muted-foreground"}`}>
          {dailyShift ?? (available ? "—" : "Indisp.")}
        </span>
        <span className="min-w-0 truncate text-[8px] text-muted-foreground">{shiftLabel}</span>
      </div>
      <div className="mb-1" title={`Referência diária: ${dailyCapacity} h. Acima de 8 h é permitido com saldo semanal. ${pendingLoad ? `${formatNumber(pendingLoad)} h são previsão de cartão pendente e não reservam capacidade até completar a preparação.` : "Cartões pendentes sem duração não entram na previsão."}${overloaded ? " Capacidade semanal excedida." : ""}`}>
        <div className={`mb-1 flex min-w-0 items-center gap-1 leading-tight tabular-nums ${overloaded ? "text-danger" : displayedLoad > dailyCapacity || pendingLoad ? "text-warning" : "text-foreground"}`}>
          <span className="sr-only">{pendingLoad ? `${formatNumber(load)} h alocadas, ${formatNumber(pendingLoad)} h previstas, ${formatNumber(dailyRemaining)} h disponíveis` : `${formatNumber(load)} h alocadas, ${formatNumber(dailyRemaining)} h disponíveis`}</span>
          <div role="progressbar" aria-label={`Carga do dia de ${person.nome} em ${formatPlanningDate(targetDay)}`}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percentage)}
            aria-valuetext={`${available && shift ? `${formatNumber(percentage)}% no turno ${shift.id}` : available ? "Turno não definido" : "Indisponível"} · ${formatNumber(load)} h alocadas · ${formatNumber(pendingLoad)} h previstas, ainda não reservadas · ${formatNumber(dailyRemaining)} h disponíveis após previsão`}
            className="h-1 min-w-5 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="flex h-full" style={{ width: `${dailyCapacity ? Math.min(100, percentage) : displayedLoad > 0 ? 100 : 0}%` }}>
              {load > 0 && <span className={`h-full ${overloaded ? "bg-danger" : load > dailyCapacity ? "bg-warning" : "bg-primary"}`}
                style={{ width: `${displayedLoad ? Math.min(100, load / displayedLoad * 100) : 0}%` }} />}
              {pendingLoad > 0 && <span className="h-full bg-warning/60" style={{ width: `${displayedLoad ? Math.min(100, pendingLoad / displayedLoad * 100) : 0}%` }} />}
            </div>
          </div>
        </div>
      </div>
      {dropTarget === `${person.id}:${targetDay}` && <p className={`mb-1 text-[8px] font-semibold ${dropTargetTone === "target" ? "text-success" : dropTargetTone === "late" || dropTargetTone === "outside" ? "text-danger" : "text-info"}`}>{dropTargetTone === "target" ? "Data-alvo" : dropTargetTone === "outside" ? "Antes da data permitida" : dropTargetTone === "late" ? "Prazo ultrapassado · atraso permitido" : dropTargetTone === "window" ? "Dentro da janela" : "Soltar aqui"}</p>}
      {placements.map((placement) => {
        const order = plan.ordens.find((item) => orderKey(item) === placement.ot);
        const missing = order ? missingPlanningData(order) : [];
        return <div key={placement.ot} data-placement-ot={placement.ot} title={missing.length ? `Dados BMA ausentes: ${missing.join(", ")}` : "Dados/horas pendentes; clique para editar."}
          className={`group relative mb-1 rounded-[4px] border px-1.5 py-1 text-[8px] ${missing.length ? "border-danger/40 bg-danger/10 text-danger" : "border-warning/40 bg-warning/10 text-warning"}`}>
          <button type="button" draggable={!busy} onDragStart={(event) => drag(event, { ot: placement.ot, lote: [placement.ot] })}
            onClick={() => openEditor(placement.ot)} title="Rascunho com dados/horas pendentes. Clique para preparar; arraste para mover."
            className="block w-full cursor-grab truncate text-left active:cursor-grabbing">
            <strong>{order?.wonum} · {order && activityMode(order).toUpperCase()}</strong> · Preparar
          </button>
          <button type="button" aria-label={`Voltar OT ${order?.wonum} à carteira`} title="Voltar à carteira"
            className="absolute right-0.5 top-0.5 rounded p-0.5 opacity-0 hover:bg-warning/20 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
            onClick={() => edit({ ...plan, posicionamentos: plan.posicionamentos?.filter((item) => item.ot !== placement.ot) })}><Undo2 size={11} /></button>
        </div>;
      })}
      {blocks.map((block) => {
        const order = plan.ordens.find((item) => orderKey(item) === block.ot);
        const missing = order ? missingPlanningData(order) : [];
        const complete = activityPlanningComplete(plan, block.ot);
        const late = order ? activityDateStatus(order, block.dia) === "late" : false;
        const sent = order ? bmaStatus[order.wonum] : undefined;
        const plannedInBma = !!order?.planejamento_bma_importado
          || (!!sent && ["planejada", "ja_planejada"].includes(sent.situacao));
        const badge = (sent && BMA_BADGES[sent.situacao])
          || (order?.planejamento_bma_importado ? BMA_BADGES.ja_planejada : undefined);
        return <div key={block.id} className="group relative mb-1">
          <button type="button" draggable={!busy} onDragStart={(event) => drag(event, { ot: block.ot, bloco: block.id, origem: person.id })}
            onPointerDown={(event) => beginPointer(event, { ot: block.ot, bloco: block.id, origem: person.id })}
            onPointerMove={movePointer} onPointerUp={finishPointer} onPointerCancel={cancelPointer}
            data-schedule-block={block.id}
            onDragOver={(event) => { if (!busy) { event.preventDefault(); event.stopPropagation(); setInsertionTarget(`${person.id}:${block.id}`); } }}
            onDragLeave={() => setInsertionTarget("")}
            onDragEnd={() => { activeDraggedOrder.current = ""; setDraggedOrderKey(""); setInsertionTarget(""); clearDropTarget(); }}
            onDrop={(event) => drop(event, targetDay, person.id, block.id)}
            title={`${formatNumber(block.horas)} h neste dia · ${block.executantes.length} pessoa(s)${conflicts.has(block.id) ? " · Capacidade semanal excedida" : ""}${missing.length ? ` · Dados BMA ausentes: ${missing.join(", ")}` : ""}${complete ? " · Alocação completa" : ""}. Clique para editar.`}
            onClick={() => { if (suppressCardClick.current) { suppressCardClick.current = false; return; } openEditor(block.ot); setBlockId(block.id); setDay(block.dia); setHours(String(block.horas)); setMembers(block.executantes); }}
            className={`block w-full touch-none cursor-grab truncate rounded-[4px] border px-1.5 py-1 text-left text-[8px] leading-3 active:cursor-grabbing ${insertionTarget === `${person.id}:${block.id}` ? "border-t-2 border-t-primary ring-2 ring-primary/40" : ""} ${conflicts.has(block.id) ? "border-danger bg-danger/15 text-danger" : complete ? "border-success bg-success/10 text-success" : missing.length ? "border-danger bg-danger/10 text-danger" : order && activityMode(order) === "pm" ? "border-info/40 bg-info/10 text-info" : "border-warning/40 bg-warning/10 text-warning"} ${late ? "border-2 border-danger bg-danger/15 ring-1 ring-danger/40" : ""}`}>
            <span className="flex min-w-0 items-center justify-between gap-1">
              <strong className="min-w-0 truncate">{order?.wonum} · {order && (activityMode(order) === "pm" ? "PM" : "CM")}</strong>
              <span className="shrink-0">{formatNumber(block.horas)}h</span>
            </span>
            {badge && <span title={sent ? `${sent.erro ?? badge[0]} · ${new Date(sent.registrado_em).toLocaleString("pt-BR")}` : badge[0]} className="block truncate text-[7px] font-semibold">{badge[0]}</span>}
          </button>
          {order && plannedInBma && <button type="button" aria-label={`Abrir OT ${order.wonum} no BMA`} title="Abrir no BMA (somente para consulta)"
            className="absolute bottom-0.5 right-0.5 z-10 rounded bg-surface-elevated/90 p-0.5 text-primary hover:bg-primary/10"
            onClick={() => void openInBma(order.wonum)}><ExternalLink size={10} /></button>}
          <button type="button" aria-label={`Devolver OT ${order?.wonum ?? block.ot} à galeria`} title="Cancelar alocação e devolver à galeria"
            className="absolute right-0.5 top-0.5 z-10 rounded bg-surface-elevated/90 p-0.5 text-muted-foreground hover:bg-danger/10 hover:text-danger"
            onClick={() => postpone(block.ot, false)}><X size={10} /></button>
        </div>;
      })}
      {!placements.length && !blocks.length && available && <span aria-hidden="true" className="grid min-h-5 place-items-center text-[10px] text-muted-foreground/60">+</span>}
    </td>;
  };

  const renderLoadCell = (person: WorkPlan["pessoas"][number], targetDay: string) => {
    if (!plan) return null;
    const dailyShift = personDailyShift(person, targetDay, plan, assignmentCalendar);
    const available = availableDay(plan, person.id, targetDay) && dailyShift !== "F" && dailyShift !== "X";
    const shiftId = dailyShift && dailyShift !== "F" && dailyShift !== "X" ? dailyShift : undefined;
    const hasShift = Boolean(ASSIGNMENT_SHIFTS.find((item) => item.id === shiftId));
    const capacity = available && hasShift ? 8 : 0;
    const allocated = dayLoad(plan, person.id, targetDay);
    const forecast = provisionalDayLoad(plan, person.id, targetDay);
    const total = allocated + forecast;
    const percentage = capacity ? total / capacity * 100 : 0;
    const overloaded = weeklyBalance(plan, person.id, targetDay).remaining < -1e-6;
    return <td key={`${person.id}:${targetDay}`} aria-label={`${person.nome} · ${planningWeekday(targetDay)} ${formatPlanningDate(targetDay)}`}
      title={`${formatNumber(allocated)} h alocadas${forecast ? ` · ${formatNumber(forecast)} h previstas, sem reserva` : ""} · ${capacity ? `${formatNumber(capacity)} h de referência` : "Indisponível"}${overloaded ? " · Capacidade semanal excedida" : ""}`}
      className={`min-w-[125px] border-b border-border px-2 py-2 align-middle ${!available ? "bg-muted/50" : overloaded ? "bg-danger/10" : "bg-surface-elevated"}`}>
      <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
        <strong className={overloaded ? "text-danger" : "text-foreground"}>{formatNumber(total)} h</strong>
        <span className="text-muted-foreground">{capacity ? `${Math.round(percentage)}%` : dailyShift === "F" || dailyShift === "X" ? "Folga" : "—"}</span>
      </div>
      <div role="progressbar" aria-label={`Carga de ${person.nome} em ${formatPlanningDate(targetDay)}`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percentage)}
        aria-valuetext={`${formatNumber(allocated)} h alocadas, ${formatNumber(forecast)} h previstas, ${formatNumber(capacity)} h de capacidade`}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
        <span className={`block h-full rounded-full ${overloaded ? "bg-danger" : forecast ? "bg-warning" : "bg-primary"}`}
          style={{ width: `${capacity ? Math.min(100, percentage) : total ? 100 : 0}%` }} />
      </div>
    </td>;
  };

  const renderDailySummaryCell = (targetDay: string) => {
    if (!plan) return null;
    const availableHours = filteredExecutants.reduce((sum, person) => {
      const shift = personDailyShift(person, targetDay, plan, assignmentCalendar);
      return sum + (availableDay(plan, person.id, targetDay) && shift !== "F" && shift !== "X" ? 8 : 0);
    }, 0);
    const scheduledHours = plan.blocos.filter((block) => block.dia === targetDay)
      .reduce((sum, block) => sum + block.horas * block.executantes.length, 0);
    const percentage = availableHours ? scheduledHours / availableHours * 100 : 0;
    return <td key={targetDay} className="sticky bottom-0 min-w-[125px] border-t border-border bg-surface-elevated px-2 py-2 text-center">
      <strong className="block text-[10px] tabular-nums text-foreground">{formatNumber(scheduledHours)} / {formatNumber(availableHours)} h</strong>
      <span className="text-[9px] text-muted-foreground">{availableHours ? `${percentage.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—"}</span>
      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full ${percentage > 100 ? "bg-danger" : "bg-success"}`}
        style={{ width: `${Math.min(100, percentage)}%` }} /></span>
    </td>;
  };

  const operationalTickerItems = [
    { label: "OTs pendentes", value: formatNumber(pendingAllocationCount), icon: List, tone: "text-danger", detail: "" },
    { label: "Horas a distribuir", value: `${formatNumber(hoursToDistribute)} h`, icon: Clock3, tone: "text-warning",
      detail: selectedMissingHours > 0 ? `${selectedMissingHours} OT(s) sem HH estimado` : "" },
    { label: "Executantes disponíveis", value: formatNumber(availableExecutantsCount), icon: UsersRound, tone: "text-primary", detail: "" },
    { label: "Capacidade do período", value: `${formatNumber(totalPeriodCapacity)} h`, icon: CalendarDays, tone: "text-info", detail: "" },
    { label: "Ocupação prevista", value: totalPeriodCapacity ? `${projectedOccupancy.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—",
      icon: Gauge, tone: projectedOccupancy > 100 ? "text-danger" : "text-success", detail: "" },
    { label: "Conflitos", value: formatNumber(conflicts.size), icon: conflicts.size ? AlertCircle : CheckCircle2,
      tone: conflicts.size ? "text-danger" : "text-success", detail: "" },
  ];

  return <>
    <Head><title>Bancada de planejamento | Planning & Scheduling Michelin</title></Head>
    <main className={`pcm-workspace mx-auto w-full max-w-none ${workflowStep === 4
      ? "pcm-document-review flex h-[calc(100dvh-65px)] min-h-[480px] flex-col gap-2 overflow-hidden p-2 sm:p-3 lg:p-4"
      : "min-h-screen space-y-3 p-3 lg:p-5"} ${workflowStep === 3 ? "pb-56 sm:pb-32 lg:pb-32" : ""}`}>
      {workflowStep !== 3 && <PlanningWorkflowSteps active={activeWorkflowStep} onNavigate={navigateSidebarWorkflow} dirty={dirty}
        selectedSectors={plan?.setores} />}
      {workflowStep === 3 && plan && <section className="pcm-operational-ticker -mx-3 -mt-3 border-y border-border bg-surface-elevated lg:-mx-5 lg:-mt-5" aria-label="Indicadores operacionais">
        <div className="relative">
          <div className="pcm-operational-ticker__viewport" role="group" tabIndex={0} aria-label="Faixa de indicadores em movimento">
            <div className="pcm-operational-ticker__track" aria-hidden="true">
              {[0, 1].map((copy) => <div key={copy} className={`pcm-operational-ticker__sequence ${copy ? "pcm-operational-ticker__copy" : ""}`}>
                {operationalTickerItems.map((item) => {
                  const Icon = item.icon;
                  return <span key={item.label} className="inline-flex shrink-0 items-center gap-2 border-r border-border/70 px-4 py-2.5 sm:gap-2.5 sm:px-6">
                    <Icon size={15} className={`${item.tone} shrink-0`} aria-hidden="true" />
                    <span className="whitespace-nowrap text-[9px] font-medium text-muted-foreground sm:text-[10px]">{item.label}</span>
                    <strong className={`whitespace-nowrap font-mono text-xs font-bold tabular-nums sm:text-sm ${item.tone}`}>{item.value}</strong>
                    {item.detail && <span className="whitespace-nowrap text-[9px] text-warning">{item.detail}</span>}
                  </span>;
                })}
              </div>)}
            </div>
          </div>
        </div>
        <p className="sr-only" role="status" aria-live="polite">Resumo operacional: {operationalTickerItems.map((item) => `${item.label}: ${item.value}${item.detail ? `, ${item.detail}` : ""}`).join(". ")}.</p>
      </section>}
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase text-primary">{isPlanningHorizonStep
            ? "Etapa 05/06 · Horizonte de planejamento"
            : isBmaSendStep ? "Etapa 06/06 · Envio ao BMA"
              : isDocumentCompletionStep ? "Etapa 06/06 · Documentos publicados" : "Etapa 04 · Montagem do Cronograma"}</p>
          <h1 className="mt-0.5 text-xl font-bold leading-tight text-foreground">{isPlanningHorizonStep
            ? "Revisão do planejamento" : isBmaSendStep ? "Enviar planejamento ao BMA"
              : isDocumentCompletionStep ? "Planejamento finalizado" : "Monte o cronograma da equipe"}</h1>
          <p className="mt-1 text-xs text-muted-foreground">{isPlanningHorizonStep
            ? "Confira os PDFs do planejamento e continue para o envio ao BMA."
            : isBmaSendStep ? "Envie as OTs ao BMA e publique os PDFs para o fluxo corporativo de e-mail."
              : isDocumentCompletionStep ? "Os documentos do planejamento foram publicados no SharePoint."
                : "Distribua as OTs entre os executantes e os dias disponíveis do período."}</p>
        </div>
        {(plan?.preparador_id || workflowStep !== 3) && <div className="flex items-center gap-2">
          {plan?.preparador_id && <span className="hidden items-center gap-1.5 text-[10px] text-muted-foreground sm:inline-flex">
            <Star size={12} className="fill-warning text-warning" aria-hidden="true" />Preparador:
            <strong className="text-foreground">{plan.pessoas.find((person) => person.id === plan.preparador_id)?.nome ?? plan.preparador_id}</strong>
          </span>}
          {workflowStep !== 3 && <>
            <button type="button" className="pcm-small-button min-h-9" disabled={busy} onClick={() => navigateWorkflow(2)}>
              <ChevronLeft size={14} />Voltar à seleção
            </button>
            <button type="button" className="pcm-small-button min-h-9" onClick={openAssignmentList}
              aria-label="Ver detalhes do planejamento" title="Ver detalhes do planejamento">
              <List size={14} />Lista de OTs
            </button>
          </>}
        </div>}
      </header>
      {assignmentListOpen && plan && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="assignment-list-title"
        onKeyDown={(event) => { if (event.key === "Escape" && !busy) setAssignmentListOpen(false); }}>
        <section className="pcm-panel flex max-h-[92vh] w-full max-w-[1500px] flex-col overflow-hidden p-4 sm:p-5">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
            <div>
              <h2 id="assignment-list-title" className="pcm-title"><List size={17} /> Lista de OTs e mão de obra</h2>
              <p className="mt-1 text-xs text-slate-400">{plan.ordens.length} OTs no planejamento · {Object.values(assignmentSelections).filter((people) => people.length).length} com mão de obra selecionada</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="pcm-primary-button" disabled={busy || plan.status !== "rascunho"
                || !Object.values(assignmentSelections).some((people) => people.length)} onClick={assignListSelections}>
                <UsersRound size={15} /> Atribuir ao cronograma
              </button>
              <button type="button" className="pcm-small-button min-h-8 px-2" aria-label="Fechar lista de OTs"
                disabled={busy} onClick={() => setAssignmentListOpen(false)}><X size={15} /></button>
            </div>
          </header>
          <label className="mt-3 block text-sm font-medium text-foreground">Filtrar por Nº OT, título ou status
            <input className="mt-1 block h-10 w-full rounded-md border border-border bg-surface-elevated px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
              aria-label="Filtrar lista de OTs" placeholder="Ex.: RES123 · inspeção · PREPARED" value={assignmentListSearch}
              onChange={(event) => setAssignmentListSearch(event.target.value)} />
          </label>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-medium text-foreground">Especialidade
              <select aria-label="Filtrar lista por especialidade" value={assignmentSpecialtyFilter}
                onChange={(event) => setAssignmentSpecialtyFilter(event.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-surface-elevated px-2 text-xs">
                <option value="">Todas as especialidades ({plan.ordens.length} OTs)</option>
                <option value="indefinida">Especialidade não definida ({assignmentSpecialtyCounts.get("indefinida") ?? 0} OTs)</option>
                <option value="qualquer">Qualquer especialidade ({assignmentSpecialtyCounts.get("qualquer") ?? 0} OTs)</option>
                {specialtyOptions.map(([code, label]) => <option key={code} value={code}>{label} ({assignmentSpecialtyCounts.get(code) ?? 0} OTs)</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-foreground">Tipo de OT
              <select aria-label="Filtrar lista por PM ou tipo E" value={assignmentTypeFilter}
                onChange={(event) => setAssignmentTypeFilter(event.target.value as typeof assignmentTypeFilter)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-surface-elevated px-2 text-xs">
                <option value="all">Todos</option><option value="pm">PM</option><option value="corretiva">Tipo E · Corretiva</option>
              </select>
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground" aria-label="Legenda de datas das OTs">
            <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-rose-500" />Prazo vencido</span>
            <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-amber-400" />Início após esta semana</span>
            <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-emerald-500" />Executável nesta semana</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Selecione a mão de obra, a data e o turno. Os cartões mostram a ocupação atual e o saldo de 8 horas do turno; a atribuição respeita disponibilidade e restrições da OT.</p>
          <div className="mt-3 min-h-0 flex-1 overflow-auto rounded border border-border bg-surface-elevated">
            <table className="min-w-[1400px] w-full border-collapse bg-surface-elevated text-left text-xs text-foreground">
              <thead className="sticky top-0 z-10 bg-surface text-foreground">
                <tr>
                  <th className="border-b border-border p-2">Nº OT</th><th className="min-w-64 border-b border-border p-2">Descrição</th>
                  <th className="border-b border-border p-2">Tipo</th><th className="border-b border-border p-2">Status</th>
                  <th className="border-b border-border p-2">Início / Prazo</th><th className="border-b border-border p-2">Alocação</th>
                  <th className="min-w-[270px] border-b border-border p-2">Data e turno</th>
                  <th className="min-w-64 border-b border-border p-2">Mão de obra</th>
                </tr>
              </thead>
              <tbody>
                {plan.ordens.filter((order) => {
                  const key = orderKey(order);
                  return !plan.blocos.some((block) => block.ot === key)
                    && normalize(`${order.wonum} ${cellText(order, "description")} ${order.status}`)
                    .includes(normalize(assignmentListSearch))
                    && (assignmentTypeFilter === "all" || activityMode(order) === assignmentTypeFilter)
                    && matchesOrderSpecialty(order, plan.requisitos[key], assignmentSpecialtyFilter);
                }).map((order) => {
                  const key = orderKey(order), requirement = plan.requisitos[key];
                  const required = requirement?.pessoas ?? 0;
                  const scheduled = allocatedDuration(plan, key);
                  const earliest = localDate(cellText(order, "sneconstraint"));
                  const latest = localDate(cellText(order, "fnlconstraint"));
                  const dateState = latest && latest < plan.inicio ? "late"
                    : earliest && earliest > plan.fim ? "outside" : "inside";
                  const dateLabel = dateState === "late" ? "Prazo vencido"
                    : dateState === "outside" ? "Início após a semana" : "Executável nesta semana";
                  const dateClass = dateState === "late" ? "border-rose-400/40 bg-rose-400/10 text-rose-700 dark:text-rose-200"
                    : dateState === "outside" ? "border-amber-400/40 bg-amber-300/10 text-amber-800 dark:text-amber-200"
                      : "border-emerald-400/40 bg-emerald-400/10 text-emerald-800 dark:text-emerald-200";
                  const selection = assignmentSelections[key] ?? [];
                  const type = activityCategory(order);
                  const typeLabel = ({ pm1: "PM1", pm2: "PM2", pm3: "PM3", corretiva: "Corretiva" } as Record<string, string>)[type]
                    ?? (cellText(order, "worktype") || "Não informado");
                  const options = plan.pessoas.filter((person) => person.dias.length > 0);
                  const updateSelection = (people: string[]) => setAssignmentSelections((current) => ({ ...current, [key]: people }));
                  const selectedNames = selection.map((id) => options.find((person) => person.id === id)?.nome).filter(Boolean);
                  const selectedCrew = selection.map((id) => options.find((person) => person.id === id))
                    .filter((person): person is WorkPlan["pessoas"][number] => !!person);
                  const selectedDate = assignmentDates[key] ?? "";
                  const selectedShift = assignmentShifts[key] ?? "";
                  const preferredShifts = selectedDate && selectedCrew[0]
                    ? personAssignmentShifts(selectedCrew[0], selectedDate, plan, assignmentCalendar) : [];
                  const shiftOptions = selectedDate && selectedCrew.length === required ? ASSIGNMENT_SHIFTS
                    .filter((shift) => preferredShifts.includes(shift.id))
                    .map((shift) => {
                      const valid = selectedCrew.every((person) => availableDay(plan, person.id, selectedDate)
                        && personCanWorkShift(person, selectedDate, plan, assignmentCalendar, shift));
                      return { ...shift, valid, ...assignmentShiftLoad(plan, selection, selectedDate, shift.start) };
                    }) : [];
                  return <tr key={key} className={`border-b border-border align-top hover:bg-muted/50 ${dateState === "late" ? "bg-rose-400/[.04]" : dateState === "outside" ? "bg-amber-300/[.04]" : ""}`}>
                    <td className="whitespace-nowrap p-2 font-semibold">{order.wonum}</td>
                    <td className="max-w-md p-2">{cellText(order, "description") || "Sem descrição"}</td>
                    <td className="whitespace-nowrap p-2">{typeLabel}</td>
                    <td className="whitespace-nowrap p-2">{order.status}</td>
                    <td className="whitespace-nowrap p-2">
                      <span>{dayMonth(cellText(order, "sneconstraint"))} / {dayMonth(cellText(order, "fnlconstraint"))}</span>
                      <span className={`mt-1 block w-fit rounded border px-1.5 py-0.5 text-[10px] ${dateClass}`}>{dateLabel}</span>
                    </td>
                    <td className="whitespace-nowrap p-2">{requirement?.duracao ? `${formatNumber(scheduled)} / ${formatNumber(requirement.duracao)} h` : "Preparação pendente"}</td>
                    <td className="p-2">
                      <label className="block text-[10px] font-medium text-muted-foreground">Data de execução
                        <input type="date" aria-label={`Data de execução da OT ${order.wonum}`} min={plan.inicio} max={plan.fim}
                          value={selectedDate} disabled={busy || selectedCrew.length !== required || !required}
                          onChange={(event) => {
                            setAssignmentDates((current) => ({ ...current, [key]: event.target.value }));
                            setAssignmentShifts((current) => ({ ...current, [key]: "" }));
                          }} className="mt-1 h-8 w-full rounded border border-border bg-surface px-2 text-xs text-foreground disabled:opacity-50" />
                      </label>
                      {selectedDate && <>
                        <div className="mt-2 text-[10px] font-semibold text-foreground">{formatPlanningDate(selectedDate)}</div>
                        <div className="mt-1 grid grid-cols-2 gap-1.5">
                          {shiftOptions.map((shift) => {
                            const percentage = Math.min(100, Math.round(shift.occupied / 8 * 100));
                            const active = selectedShift === shift.id;
                            return <button key={shift.id} type="button" aria-pressed={active}
                              aria-label={`${shift.label}: ${formatNumber(shift.occupied)} horas ocupadas e ${formatNumber(shift.available)} disponíveis`}
                              disabled={busy || !shift.valid || shift.available <= 0}
                              onClick={() => setAssignmentShifts((current) => ({ ...current, [key]: active ? "" : shift.id }))}
                              className={`min-w-0 rounded border p-1.5 text-left disabled:cursor-not-allowed disabled:opacity-40 ${active ? "border-sky-400 bg-sky-400/10 ring-1 ring-sky-400/40" : "border-border bg-surface"}`}>
                              <span className="flex items-center justify-between gap-1"><b>{shift.id}</b><span className="tabular-nums">{percentage}%</span></span>
                              <span className="mt-0.5 block truncate text-[9px] text-muted-foreground">{formatNumber(shift.occupied)} h ocup. · {formatNumber(shift.available)} h disp.</span>
                              <span className="mt-1 block h-1 overflow-hidden rounded bg-muted"><span className="block h-full bg-sky-500" style={{ width: `${percentage}%` }} /></span>
                            </button>;
                          })}
                        </div>
                        {selectedCrew.length !== required && <span className="mt-1 block text-[10px] text-amber-600">Selecione a equipe para ver os turnos disponíveis.</span>}
                        {selectedCrew.length === required && assignmentCalendarLoaded && !shiftOptions.some((shift) => shift.valid)
                          && <span className="mt-1 block text-[10px] text-amber-600">Sem turno compatível para toda a equipe nesta data.</span>}
                        {selectedCrew.some((person) => plan.equipe.executantes.find((member) => member.orgid === person.orgid
                          && member.matricula === person.matricula)?.jornada === "equipe") && !assignmentCalendarLoaded
                          && <span className="mt-1 block text-[10px] text-muted-foreground">Carregando calendário de turnos...</span>}
                      </>}
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        <button type="button" aria-label={`Selecionar mão de obra para OT ${order.wonum}`}
                          aria-expanded={assignmentPeopleOpenOt === key} aria-controls={`assignment-people-${key}`}
                          disabled={busy || !required || !options.length}
                          onClick={() => setAssignmentPeopleOpenOt((current) => current === key ? "" : key)}
                          className="flex h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-border bg-surface-elevated px-2 text-left text-xs text-foreground disabled:opacity-45">
                          <span className="truncate">{selectedNames.length ? selectedNames.join(", ") : required ? `Selecione a mão de obra (${required})` : "Prepare quantidade de pessoas"}</span>
                          <ChevronRight size={14} className={`shrink-0 transition-transform ${assignmentPeopleOpenOt === key ? "rotate-90" : ""}`} />
                        </button>
                        {!!selection.length && <button type="button" aria-label={`Limpar mão de obra da OT ${order.wonum}`}
                          title="Limpar mão de obra selecionada" disabled={busy}
                          onClick={() => {
                            updateSelection([]);
                            setAssignmentShifts((current) => ({ ...current, [key]: "" }));
                          }} className="pcm-small-button size-9 shrink-0 p-0"><X size={14} /></button>}
                      </div>
                      {assignmentPeopleOpenOt === key && <div id={`assignment-people-${key}`} role="group"
                        aria-label={`Mão de obra para OT ${order.wonum}; selecione ${required} pessoas`}
                        className="mt-1 max-h-40 w-full space-y-1 overflow-y-auto rounded-md border border-border bg-surface p-2 text-xs shadow-lg">
                        {options.map((person) => {
                          const checked = selection.includes(person.id);
                          const occupancy = personOccupancy.get(person.id);
                          const percentage = occupancy?.percentage ?? 0;
                          const loadTone = percentage >= 100 ? "bg-rose-500" : percentage >= 80 ? "bg-amber-400" : "bg-emerald-500";
                          return <label key={person.id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-muted/50">
                            <input type="checkbox" name={`assignment-crew-${key}`}
                              checked={checked} disabled={busy || selection.length >= required && !checked}
                              onChange={(event) => {
                                updateSelection(event.target.checked
                                  ? [...selection, person.id] : selection.filter((id) => id !== person.id));
                                setAssignmentShifts((current) => ({ ...current, [key]: "" }));
                              }} className="mt-0.5 accent-sky-500 disabled:opacity-45" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">{person.nome} · {person.funcao_descricao}</span>
                              <span className="mt-1 flex items-center gap-2">
                                <span role="progressbar" aria-label={`Carga de ${person.nome} no período planejado`}
                                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percentage)}
                                  aria-valuetext={`${percentage}% · ${formatNumber(occupancy?.occupied ?? 0)} de ${formatNumber(occupancy?.capacity ?? 0)} horas`}
                                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                                  <span className={`block h-full ${loadTone}`} style={{ width: `${Math.min(100, percentage)}%` }} />
                                </span>
                                <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                  {percentage}% · {formatNumber(occupancy?.occupied ?? 0)}/{formatNumber(occupancy?.capacity ?? 0)} h
                                </span>
                              </span>
                            </span>
                          </label>;
                        })}
                        {!options.length && <span className="text-muted-foreground">Nenhuma mão de obra disponível.</span>}
                      </div>}
                      {required > 1 && <span className="mt-1 block text-[10px] text-slate-400">{selection.length}/{required} selecionados</span>}
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          <footer className="mt-3 flex justify-end border-t border-white/10 pt-3">
            <button type="button" className="pcm-small-button" disabled={busy} onClick={() => setAssignmentListOpen(false)}>Fechar</button>
          </footer>
        </section>
      </div>}
      {ordersDialogOpen && plan && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="database-orders-title">
        <section className="pcm-panel flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden p-4 sm:p-5">
          <header className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
            <div>
              <h2 id="database-orders-title" className="pcm-title"><Database size={17} /> Atividades disponíveis no banco</h2>
              <p className="mt-1 text-xs text-slate-400">{availableDatabaseOrders.length} PM(s) elegíveis · {selectedDatabaseOrders.length} selecionada(s)</p>
            </div>
            <button type="button" className="pcm-small-button min-h-8 px-2" aria-label="Fechar atividades do banco"
              disabled={busy} onClick={() => setOrdersDialogOpen(false)}><X size={15} /></button>
          </header>
          <label className="mt-3 block text-sm font-medium text-foreground">Filtrar por Nº OT, título, tipo ou status
            <input className="mt-1 block h-11 w-full rounded-md border border-border bg-surface-elevated px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
              aria-label="Filtrar OTs por número, título, tipo ou status" placeholder="Ex.: RES123 · PM3 · PREPARED"
              value={databaseOrderSearch} onChange={(event) => setDatabaseOrderSearch(event.target.value)} />
          </label>
          <p className="mt-1 text-xs text-muted-foreground">Somente tipo I ou S com título iniciado por PM · status WSCH/PREPARED; WFSCH apenas para OTs na nuvem deste plano.</p>
          {ordersError && <p role="alert" className="mt-3 text-sm text-rose-300">{ordersError}</p>}
          {ordersLoading ? <p role="status" className="flex items-center gap-2 py-10 text-sm text-slate-300"><LoaderCircle size={16} className="animate-spin" /> Carregando OTs do banco...</p>
            : <div className="mt-3 min-h-0 flex-1 overflow-auto rounded border border-border bg-surface-elevated">
              <table className="min-w-[1050px] w-full border-collapse bg-surface-elevated text-left text-xs text-foreground">
                <thead className="sticky top-0 z-10 bg-surface text-foreground">
                  <tr>
                    <th className="w-9 border-b border-border p-2"><input type="checkbox" aria-label="Selecionar todas as OTs disponíveis"
                      checked={availableDatabaseOrders.length > 0 && selectedDatabaseOrders.length === availableDatabaseOrders.length}
                      disabled={!availableDatabaseOrders.length || busy}
                      onChange={(event) => setSelectedDatabaseOrders(event.target.checked ? availableDatabaseOrders.map(orderKey) : [])} /></th>
                    <th className="border-b border-border p-2">Nº OT</th><th className="min-w-64 border-b border-border p-2">Título</th><th className="border-b border-border p-2">Tipo</th>
                    <th className="border-b border-border p-2">Não iniciar antes de</th><th className="border-b border-border p-2">Terminar antes de</th>
                    <th className="border-b border-border p-2">Status</th><th className="border-b border-border p-2">Pessoas</th><th className="border-b border-border p-2">Duração</th>
                  </tr>
                </thead>
                <tbody>
                  {availableDatabaseOrders.map((order) => {
                    const key = orderKey(order);
                    const laborRows = plannedLabor(order);
                    const peopleCount = laborRows.reduce((total, row) => total + (Number(row.quantity.replace(",", ".")) || 0), 0);
                    const databaseDuration = Number(cellText(order, "estdur").replace(",", "."));
                    const duration = databaseDuration > 0 ? databaseDuration : Number(plan.requisitos[key]?.duracao) || 0;
                    const durationLabel = Number.isFinite(duration) && duration > 0
                      ? `${Math.floor(duration)}:${String(Math.round((duration % 1) * 60)).padStart(2, "0")} h`
                      : "Não informado";
                    const type = activityCategory(order);
                    const typeLabel = ({ pm1: "PM1", pm2: "PM2", pm3: "PM3", corretiva: "Corretiva" } as Record<string, string>)[type]
                      ?? (cellText(order, "worktype") || "Não informado");
                    const formatConstraint = (key: string) => {
                      const value = cellText(order, key);
                      const parsed = localDate(value);
                      return parsed ? formatPlanningDate(parsed) : value || "Não informado";
                    };
                    const requiredPeople = peopleCount || plan.requisitos[key]?.pessoas || 0;
                    return <tr key={key} className="border-b border-border align-top text-foreground hover:bg-muted/70">
                      <td className="p-2"><input type="checkbox" aria-label={`Selecionar OT ${order.wonum}`} checked={selectedDatabaseOrders.includes(key)} disabled={busy}
                        onChange={(event) => setSelectedDatabaseOrders((current) => event.target.checked
                          ? [...current, key] : current.filter((item) => item !== key))} /></td>
                      <td className="whitespace-nowrap p-2 font-semibold text-foreground">{order.wonum}</td>
                      <td className="max-w-sm p-2 text-foreground">{cellText(order, "description") || "Sem título"}</td>
                      <td className="whitespace-nowrap p-2">{typeLabel}</td>
                      <td className="whitespace-nowrap p-2">{formatConstraint("sneconstraint")}</td>
                      <td className="whitespace-nowrap p-2">{formatConstraint("fnlconstraint")}</td>
                      <td className="whitespace-nowrap p-2">{order.status}{plan.requisitos[key]?.na_nuvem ? " · nuvem" : ""}</td>
                      <td className="whitespace-nowrap p-2">{requiredPeople || "Não informado"}</td>
                      <td className="whitespace-nowrap p-2">{durationLabel}</td>
                    </tr>;
                  })}
                  {!availableDatabaseOrders.length && <tr><td colSpan={9} className="border-b border-border p-8 text-center text-muted-foreground">Nenhuma PM elegível corresponde a esta busca.</td></tr>}
                </tbody>
              </table>
            </div>}
          <footer className="mt-3 flex flex-wrap justify-end gap-2 border-t border-white/10 pt-3">
            <button type="button" className="pcm-small-button" disabled={busy} onClick={() => setOrdersDialogOpen(false)}>Cancelar</button>
            <button type="button" className="pcm-primary-button" disabled={busy || !selectedDatabaseOrders.length || plan.status !== "rascunho"}
              onClick={() => void addSelectedDatabaseOrders()}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
              Adicionar selecionadas ao cronograma
            </button>
          </footer>
        </section>
      </div>}
      {crewChoice && plan && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="crew-choice-title"
        onKeyDown={(event) => { if (event.key === "Escape") { setCrewChoice(null); setCrewChoiceSelection([]); setCrewChoiceError(""); } }}>
        <section className="pcm-panel flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden p-4 sm:p-5">
          <header className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
            <div>
              <h2 id="crew-choice-title" className="pcm-title"><UsersRound size={17} /> Escolher equipe da atividade</h2>
              <p className="mt-1 text-sm font-semibold text-sky-200">
                {plan.ordens.find((order) => orderKey(order) === crewChoice.key)?.wonum} · {cellText(plan.ordens.find((order) => orderKey(order) === crewChoice.key)!, "description")}
              </p>
              <p className="mt-1 text-xs text-slate-400">Selecione exatamente {plan.requisitos[crewChoice.key]?.pessoas} executantes · destino inicial: {plan.pessoas.find((person) => person.id === crewChoice.person)?.nome} · {formatPlanningDate(crewChoice.day)}</p>
            </div>
            <button type="button" className="pcm-small-button min-h-8 px-2" aria-label="Cancelar escolha da equipe"
              onClick={() => { setCrewChoice(null); setCrewChoiceSelection([]); setCrewChoiceError(""); }}><X size={15} /></button>
          </header>
          {crewChoiceError && <p role="alert" className="mt-3 text-sm text-rose-300">{crewChoiceError}</p>}
          <div className="min-h-0 flex-1 overflow-y-auto py-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {plan.pessoas.map((person) => {
                const selectedPerson = crewChoiceSelection.includes(person.id);
                const available = crewChoiceAvailable(person.id);
                const required = plan.requisitos[crewChoice.key]?.pessoas ?? 0;
                return <label key={person.id} className={`flex gap-2 rounded-lg border p-3 text-sm ${selectedPerson ? "border-sky-400 bg-sky-400/10" : "border-white/10 bg-black/10"} ${!available && !selectedPerson ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:border-sky-400/50"}`}>
                  <input type="checkbox" aria-label={`Selecionar ${person.nome}`} checked={selectedPerson}
                    disabled={person.id === crewChoice.person || !available && !selectedPerson}
                    onChange={(event) => {
                        if (event.target.checked && crewChoiceSelection.length >= required) {
                          setCrewChoiceError(`Esta OT exige exatamente ${required} executantes.`);
                          return;
                        }
                        setCrewChoiceError("");
                        setCrewChoiceSelection(event.target.checked
                          ? [...crewChoiceSelection, person.id]
                          : crewChoiceSelection.filter((id) => id !== person.id));
                    }} />
                  <span className="min-w-0 flex-1"><span className="block font-semibold text-white">{person.nome}{person.id === crewChoice.person ? " · destino" : ""}</span>
                    <span className="mt-0.5 block text-xs text-slate-400">{person.funcao_descricao} · {person.orgid}/{person.matricula}</span>
                    <span className={`mt-1 block text-[10px] ${available ? "text-emerald-300" : "text-rose-300"}`}>
                      {available ? crewChoice.exactDay ? `Disponível em ${formatPlanningDate(crewChoice.day)}` : "Disponível na semana da atividade" : "Indisponível para esta atividade"}
                    </span>
                  </span>
                </label>;
              })}
            </div>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <span className="text-xs text-slate-400">{crewChoiceSelection.length} / {plan.requisitos[crewChoice.key]?.pessoas} selecionados</span>
            <div className="flex gap-2">
              <button type="button" className="pcm-small-button" onClick={() => { setCrewChoice(null); setCrewChoiceSelection([]); setCrewChoiceError(""); }}>Cancelar</button>
              <button type="button" className="pcm-primary-button"
                disabled={crewChoiceSelection.length !== (plan.requisitos[crewChoice.key]?.pessoas ?? 0)
                  || !crewChoiceSelection.includes(crewChoice.person)
                  || crewChoiceSelection.some((personId) => !crewChoiceAvailable(personId))}
                onClick={confirmCrewChoice}><CheckCircle2 size={15} /> Adicionar atividade</button>
            </div>
          </footer>
        </section>
      </div>}
      {pdfDialogOpen && plan && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby={pdfZipConfirmOpen ? "pdf-zip-confirm-title" : "pdf-export-title"}>
        <section className="pcm-panel max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-5">
          {pdfZipConfirmOpen ? <>
            <header className="flex items-start gap-3">
              <div className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Download size={23} aria-hidden="true" /></div>
              <div><h2 id="pdf-zip-confirm-title" className="pcm-title">Confirmar ZIP de cronogramas</h2>
                <p className="mt-1 text-sm text-muted-foreground">Serão gerados {selectedPdfPeople.length} PDFs individuais para o período {formatPlanningDate(plan.inicio)} a {formatPlanningDate(plan.fim)}.</p></div>
            </header>
            <p className="border-y border-border py-3 text-sm text-muted-foreground">O arquivo será montado com os dados atuais do planejamento. Nenhuma revisão será salva ou avançada.</p>
            {busy && <div className="space-y-2" role="status" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-foreground"><LoaderCircle size={19} className="animate-spin" aria-hidden="true" /> Gerando {selectedPdfPeople.length} cronogramas e preparando o arquivo ZIP...</p>
              <div role="progressbar" aria-label="Geração do arquivo ZIP" aria-valuetext="Gerando os cronogramas selecionados" className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full w-1/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
              </div>
            </div>}
            <footer className="flex flex-wrap justify-end gap-2">
              <button type="button" className="pcm-small-button" disabled={busy} onClick={() => setPdfZipConfirmOpen(false)}>Voltar à seleção</button>
              <button type="button" className="pcm-primary-button" disabled={busy || !selectedPdfPeople.length} onClick={() => void downloadSelectedPdfsZip()}>
                {busy ? <LoaderCircle size={19} className="animate-spin" /> : <Download size={20} />}
                {busy ? "Gerando ZIP..." : "Confirmar e gerar ZIP"}
              </button>
            </footer>
          </> : <>
            <header className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3"><div className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Download size={23} aria-hidden="true" /></div>
                <div><h2 id="pdf-export-title" className="pcm-title">Exportar cronogramas</h2>
                  <p className="mt-1 text-sm text-muted-foreground">PDF geral ou cronogramas individuais selecionados.</p></div></div>
              <button type="button" className="pcm-small-button min-h-10 px-2" aria-label="Fechar exportação de PDF"
                disabled={busy} onClick={() => setPdfDialogOpen(false)}><X size={19} /></button>
            </header>
            <button type="button" className="pcm-primary-button min-h-12 w-full justify-center" disabled={busy || !hasAnyAllocation}
              onClick={() => void downloadPdf()}>
              {busy ? <LoaderCircle size={20} className="animate-spin" /> : <Download size={20} />}
              Baixar PDF geral
            </button>
            <section aria-labelledby="pdf-people-title" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><h3 id="pdf-people-title" className="text-sm font-semibold text-foreground">PDFs individuais</h3>
                  <p className="text-xs text-muted-foreground">{selectedPdfPeople.length} de {pdfPeople.length} integrantes selecionados</p></div>
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" checked={pdfPeople.length > 0 && selectedPdfPeople.length === pdfPeople.length}
                    disabled={busy || !pdfPeople.length}
                    onChange={(event) => setSelectedPdfPeople(event.target.checked ? pdfPeople.map((person) => person.id) : [])} />
                  Selecionar toda a equipe
                </label>
              </div>
              <label className="block text-sm text-muted-foreground">Filtrar integrantes
                <input className="mt-1 w-full" type="search" value={pdfPeopleSearch} disabled={busy}
                  placeholder="Nome, função ou matrícula"
                  onChange={(event) => setPdfPeopleSearch(event.target.value)} />
              </label>
              <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {filteredPdfPeople.map((person) => <li key={person.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/70">
                    <input type="checkbox" checked={selectedPdfPeople.includes(person.id)} disabled={busy}
                      onChange={(event) => setSelectedPdfPeople((current) => event.target.checked
                        ? [...current, person.id] : current.filter((id) => id !== person.id))} />
                    <span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{person.nome}</span>
                      <span className="block truncate text-xs text-muted-foreground">{person.funcao_descricao} · {person.matricula}</span></span>
                  </label>
                </li>)}
                {!filteredPdfPeople.length && <li className="p-4 text-center text-sm text-muted-foreground">Nenhum integrante corresponde à busca.</li>}
              </ul>
              <footer className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
                <button type="button" className="pcm-small-button min-h-11" disabled={busy || !selectedPdfPeople.length}
                  onClick={requestSelectedPdfExport}>
                  {busy ? <LoaderCircle size={19} className="animate-spin" /> : <Download size={20} />}
                  {selectedPdfPeople.length > 1 ? `Gerar ZIP (${selectedPdfPeople.length} PDFs)` : "Baixar PDF individual"}
                </button>
              </footer>
            </section>
          </>}
        </section>
      </div>}
      {orderFilterDialogOpen && plan && <div className="fixed inset-0 z-[105] flex items-center justify-center bg-black/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="order-filters-title"
        onKeyDown={(event) => { if (event.key === "Escape") setOrderFilterDialogOpen(false); }}>
        <section className="pcm-panel flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden p-4 sm:p-5">
          <header className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
            <div><h2 id="order-filters-title" className="pcm-title"><SlidersHorizontal size={17} /> Filtros de OTs</h2>
              <p className="mt-1 text-xs text-slate-400">{pendingBySpecialty.total} OT(s) ainda pendentes no período</p></div>
            <button type="button" className="pcm-small-button min-h-8 px-2" aria-label="Fechar filtros"
              onClick={() => setOrderFilterDialogOpen(false)}><X size={15} /></button>
          </header>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-slate-300 sm:col-span-2">Buscar atividade
                <input className={`${input} mt-1`} aria-label="Buscar atividade" placeholder="OT, descrição ou local" value={draftSearch}
                  onChange={(event) => setDraftSearch(event.target.value)} />
              </label>
              <label className="text-xs text-slate-300">Tipo de OT
                <select className={`${input} mt-1`} aria-label="Filtrar tipo de OT" value={draftCategoryFilter}
                  onChange={(event) => setDraftCategoryFilter(event.target.value)}>
                  <option value="">Todos os tipos</option><option value="pm1">PM1</option><option value="pm2">PM2</option>
                  <option value="pm3">PM3</option><option value="outras-pm">Outras PM</option><option value="corretiva">Corretiva</option>
                </select>
              </label>
              <label className="text-xs text-slate-300">Especialidade
                <select className={`${input} mt-1`} aria-label="Filtrar por especialidade" value={draftSpecialtyFilter}
                  onChange={(event) => setDraftSpecialtyFilter(event.target.value)}>
                  <option value="">Todas as especialidades</option><option value="indefinida">Especialidade não definida</option>
                  <option value="qualquer">Qualquer especialidade (Todos)</option>
                  {specialtyOptions.map(([key, label]) => <option key={key} value={key}>{label} · {pendingBySpecialty.counts.get(key) ?? 0} OTs</option>)}
                </select>
              </label>
            </div>
            <section aria-labelledby="filter-specialty-counts-title">
              <h3 id="filter-specialty-counts-title" className="border-b border-white/10 pb-2 text-sm font-semibold text-white">OTs pendentes por especialidade</h3>
              <div className="mt-2 space-y-2">
                {[["indefinida", "Sem especialidade"], ...specialtyOptions].map(([key, label]) => {
                  const count = pendingBySpecialty.counts.get(key) ?? 0;
                  const percentage = pendingBySpecialty.total ? Math.round(count / pendingBySpecialty.total * 100) : 0;
                  return <div key={key} className="grid grid-cols-[minmax(0,1fr)_2fr_auto] items-center gap-3 text-xs">
                    <span className="truncate text-slate-300">{label}</span>
                    <span className="h-1.5 overflow-hidden rounded bg-white/10"><span className="block h-full bg-amber-300"
                      style={{ width: `${percentage}%` }} /></span>
                    <span className="w-20 text-right tabular-nums text-slate-400">{count} OTs · {percentage}%</span>
                  </div>;
                })}
              </div>
            </section>
          </div>
          <footer className="flex flex-wrap justify-between gap-2 border-t border-white/10 pt-3">
            <button type="button" className="pcm-small-button" onClick={() => {
              setDraftSearch(""); setDraftSpecialtyFilter(""); setDraftCategoryFilter("");
            }}>Limpar OTs</button>
            <div className="flex gap-2">
              <button type="button" className="pcm-small-button" onClick={() => setOrderFilterDialogOpen(false)}>Cancelar</button>
              <button type="button" className="pcm-primary-button" onClick={applyOrderFilters}><CheckCircle2 size={15} /> OK</button>
            </div>
          </footer>
        </section>
      </div>}
      {executantFilterDialogOpen && plan && <div className="fixed inset-0 z-[105] flex items-center justify-center bg-black/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="executant-filters-title"
        onKeyDown={(event) => { if (event.key === "Escape") setExecutantFilterDialogOpen(false); }}>
        <section className="pcm-panel flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden p-4 sm:p-5">
          <header className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
            <div><h2 id="executant-filters-title" className="pcm-title"><UsersRound size={17} /> Filtros de executantes</h2>
              <p className="mt-1 text-xs text-slate-400">Capacidade ocupada no horizonte do planejamento</p></div>
            <button type="button" className="pcm-small-button min-h-8 px-2" aria-label="Fechar filtros de executantes"
              onClick={() => setExecutantFilterDialogOpen(false)}><X size={15} /></button>
          </header>
          <label className="mt-3 flex cursor-pointer items-center gap-2 border-b border-white/10 pb-3 text-xs font-semibold text-white">
            <input type="checkbox" aria-label="Selecionar todos os executantes no filtro"
              checked={draftExecutantFilter === null || draftExecutantFilter.length === plan.pessoas.length}
              onChange={(event) => setDraftExecutantFilter(event.target.checked ? null : [])} /> Todos ({plan.pessoas.length})
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto py-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {plan.pessoas.map((person) => {
                const selectedPeople = draftExecutantFilter ?? plan.pessoas.map((item) => item.id);
                const checked = selectedPeople.includes(person.id);
                const occupancy = personOccupancy.get(person.id) ?? { capacity: 0, occupied: 0, percentage: 0 };
                return <label key={person.id} className="flex cursor-pointer gap-2 rounded border border-white/10 bg-black/10 p-2 text-xs text-slate-200 hover:bg-white/[.04]">
                  <input type="checkbox" aria-label={`Filtrar executante ${person.nome}`} checked={checked} className="mt-0.5 accent-sky-400"
                    onChange={(event) => {
                      const next = event.target.checked ? [...selectedPeople, person.id] : selectedPeople.filter((id) => id !== person.id);
                      setDraftExecutantFilter(next.length === plan.pessoas.length ? null : next);
                    }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex justify-between gap-2"><span className="truncate font-medium">{person.nome} · {person.funcao_descricao}</span>
                      <span className={occupancy.percentage > 100 ? "shrink-0 text-rose-300" : "shrink-0 text-slate-400"}>{occupancy.percentage}%</span></span>
                    <span className="mt-1 block h-1.5 overflow-hidden rounded bg-white/10">
                      <span className={`block h-full ${occupancy.percentage > 100 ? "bg-rose-400" : "bg-sky-400"}`}
                        style={{ width: `${Math.min(100, occupancy.percentage)}%` }} />
                    </span>
                    <span className="mt-1 block text-[10px] text-slate-500">{formatNumber(occupancy.occupied)} / {formatNumber(occupancy.capacity)} h</span>
                  </span>
                </label>;
              })}
            </div>
          </div>
          <footer className="flex flex-wrap justify-between gap-2 border-t border-white/10 pt-3">
            <button type="button" className="pcm-small-button" onClick={() => setDraftExecutantFilter(null)}>Todos</button>
            <div className="flex gap-2">
              <button type="button" className="pcm-small-button" onClick={() => setExecutantFilterDialogOpen(false)}>Cancelar</button>
              <button type="button" className="pcm-primary-button" onClick={applyExecutantFilters}><CheckCircle2 size={15} /> OK</button>
            </div>
          </footer>
        </section>
      </div>}
      {error && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-sky-400/30 bg-sky-400/10 p-4 text-sm text-sky-200">{message}</p>}
      {busy && <p role="status" className="flex items-center gap-2 text-sm text-sky-200"><LoaderCircle size={16} className="animate-spin" /> Processando. Aguarde antes de iniciar outra ação.</p>}
      {!plan ? <p role={busy ? "status" : undefined} className="flex items-center gap-2 text-slate-400">{busy && <LoaderCircle size={17} className="animate-spin" />}{busy ? "Carregando planejamento..." : "Abra um planejamento pela carteira ou pelo acompanhamento."}</p> : <>
        <div className={workflowStep === 3 ? "contents" : "hidden"}>
        {!!conflicts.size && <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-400/10 p-4 text-sm text-rose-200">{conflicts.size} alocação(ões) com capacidade semanal excedida. {plan.status === "rascunho" ? "Prévia pode ser salva como rascunho; confirmação bloqueada." : "Plano já confirmado: ajuste a capacidade semanal antes de salvar a revisão."} Redistribua para outro integrante com saldo ou retire atividades.</p>}
        <fieldset disabled={busy} className="min-w-0 space-y-5 disabled:opacity-60">
          <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(280px,25%)_minmax(0,1fr)]">
          <section className="pcm-allocation-dock sticky top-0 z-40 flex h-[calc(100dvh-20rem)] min-h-[320px] w-full min-w-0 flex-col overflow-hidden rounded-lg border border-white/10 p-2 backdrop-blur-xl xl:h-[calc(100dvh-18rem)]" aria-label={scheduleViewMode === "list" ? "Filtros para lista de OTs" : "Carteira de OTs"}>
            {scheduleViewMode === "list" ? <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain pr-1">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <span className="text-[10px] font-semibold text-foreground">Filtros da lista</span>
                <button type="button" className="pcm-small-button min-h-7 px-2 py-1 text-[9px]" onClick={() => {
                  clearFilters(); setListStatusFilter(""); setListDeadlineFilter("all"); setListTargetDateFilter("all");
                }}>Limpar</button>
              </div>
              <span className="text-[10px] text-muted-foreground">{listVisibleOrders.length} OT(s) para atribuir</span>
              <label className="text-[10px] font-medium text-muted-foreground">Buscar OT
                <span className="relative mt-1 block">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Número, descrição ou local"
                    className="h-9 w-full rounded border border-border bg-surface-elevated pl-8 pr-2 text-[10px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                </span>
              </label>
              <label className="text-[10px] font-medium text-muted-foreground">Especialidade
                <select className="mt-1 h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                  aria-label="Filtrar lista por especialidade" value={specialtyFilter} onChange={(event) => setSpecialtyFilter(event.target.value)}>
                  <option value="">Todas as especialidades</option><option value="indefinida">Sem especialidade</option>
                  <option value="qualquer">Qualquer especialidade</option>
                  {specialtyOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="text-[10px] font-medium text-muted-foreground">Tipo de OT
                <select className="mt-1 h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                  aria-label="Filtrar lista por tipo" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                  <option value="">Todos os tipos</option><option value="pm1">PM1</option><option value="pm2">PM2</option>
                  <option value="pm3">PM3</option><option value="outras-pm">Outras PM</option><option value="corretiva">Corretiva</option>
                </select>
              </label>
              <label className="text-[10px] font-medium text-muted-foreground">Status BMA
                <select className="mt-1 h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                  aria-label="Filtrar lista por status BMA" value={listStatusFilter} onChange={(event) => setListStatusFilter(event.target.value)}>
                  <option value="">Todos os status</option>
                  {listStatusOptions.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </label>
              <label className="text-[10px] font-medium text-muted-foreground">Prazo operacional
                <select className="mt-1 h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                  aria-label="Filtrar lista por prazo" value={listDeadlineFilter} onChange={(event) => setListDeadlineFilter(event.target.value as ListDeadlineFilter)}>
                  <option value="all">Todos os prazos</option><option value="overdue">Atrasadas</option>
                  <option value="within">No prazo</option><option value="future">Iniciam depois</option>
                  <option value="unknown">Prazo não informado</option>
                </select>
              </label>
              <label className="text-[10px] font-medium text-muted-foreground">Data-alvo em relação ao período
                <select className="mt-1 h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                  aria-label="Filtrar lista por data-alvo" value={listTargetDateFilter} onChange={(event) => setListTargetDateFilter(event.target.value as ListTargetDateFilter)}>
                  <option value="all">Todas as datas-alvo</option><option value="within">Alvo no período</option>
                  <option value="after">Antecipável · alvo após o período</option>
                  <option value="before">Alvo antes do período</option><option value="missing">Sem data-alvo</option>
                </select>
              </label>
              <p className="text-[9px] leading-4 text-muted-foreground">Combine prazo e data-alvo para encontrar, por exemplo, OTs atrasadas com alvo dentro deste período.</p>
              <button type="button" className="pcm-small-button min-h-8 justify-center px-2 py-1 text-[10px]"
                onClick={openAssignmentList}><List size={13} />Detalhes completos</button>
            </div> : <div className="contents">
            <div className="flex flex-col items-center gap-2">
              <button type="button" className="pcm-small-button min-h-8 shrink-0 justify-center px-2 py-1" aria-label="Atualizar Planejamento" title={dirty ? "Confirme o planejamento atual antes de atualizar." : "Atualiza o banco e consulta a programação em uma sessão BMA; não grava no BMA."}
                disabled={busy || dirty || plan.status !== "rascunho"} onClick={() => void importScheduleFromBma()}>
                <RefreshCw size={14} /><span className="hidden sm:inline">Atualizar Planejamento</span>
              </button>
              <button type="button" className="pcm-small-button min-h-8 shrink-0 px-2 py-1" aria-label="Filtrar OTs" aria-haspopup="dialog"
                aria-expanded={orderFilterDialogOpen} onClick={openOrderFilters}>
                <SlidersHorizontal size={14} /><span>Filtro OTs{activeOrderFilterCount ? ` · ${activeOrderFilterCount}` : ""}</span>
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 pt-2 text-[11px]">
              <label className="flex items-center gap-2 text-sky-200"><input type="checkbox" aria-label="Selecionar todas as OTs filtradas"
                checked={visible.length > 0 && checked.length === visible.length} disabled={!visible.length}
                ref={(element) => { if (element) element.indeterminate = checked.length > 0 && checked.length < visible.length; }}
                onChange={(e) => markOrders(visible.map(orderKey), e.target.checked)} /> Selecionar todas ({visible.length})</label>
              <div draggable={!busy && checked.length > 0} onDragStart={(e) => { if (checked[0]) drag(e, { ot: checked[0], lote: checked }); }}
                className={`flex cursor-grab items-center gap-1 rounded border border-dashed px-2 py-1 text-sky-200 ${checked.length ? "border-sky-400/40 bg-sky-400/5" : "border-white/10 text-slate-500"}`}>
                <GripVertical size={13} /> Arrastar lote
              </div>
                      <span className="ml-auto text-[10px] text-slate-400">{checked.length} selecionada(s)</span>
            </div>
                    <nav className="mt-2 grid grid-cols-2 gap-1" aria-label="Categorias da carteira de OTs">
                      {([[
                        "all", "Todas", galleryCounts.all,
                      ], ["overdue", "Atrasadas", galleryCounts.overdue], ["pm", "PM", galleryCounts.pm], ["corretiva", "CM", galleryCounts.corretiva]] as const).map(([filter, label, count]) =>
                        <button key={filter} type="button" aria-pressed={galleryFilter === filter}
                          onClick={() => { setGalleryFilter(filter); setLimit(GALLERY_PAGE_SIZE); }}
                          className={`min-h-8 rounded px-2 text-[10px] font-semibold ${galleryFilter === filter ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-muted-foreground hover:bg-muted"}`}>
                          {label}<span className="ml-1 tabular-nums">{count}</span>
                        </button>)}
                    </nav>
                    <label className="relative mt-2 block min-w-0">
                      <span className="sr-only">Buscar por OT, título ou equipamento</span>
                      <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                      <input value={search} onChange={(event) => { setSearch(event.target.value); setLimit(GALLERY_PAGE_SIZE); }}
                        placeholder="Buscar OT, título ou equipamento..."
                        className="h-9 w-full rounded border border-border bg-surface-elevated pl-8 pr-2 text-[11px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                    </label>
            <div ref={gallery} className="mt-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain pr-1 pb-1" aria-label="Carteira vertical de OTs">
              {visible.slice(0, limit).map((order, index) => {
                const key = orderKey(order), req = plan.requisitos[key], done = allocatedDuration(plan, key);
                const missing = missingPlanningData(order);
                const periodRange = dayMonthRange(cellText(order, "sneconstraint"), cellText(order, "fnlconstraint"));
                const targetRange = dayMonthRange(cellText(order, "targstartdate"), cellText(order, "targcompdate"));
                const preparation = plannedLabor(order);
                const preparationPeople = preparation.reduce((sum, row) => sum + (Number(row.quantity.replace(",", ".")) || 0), 0);
                const peopleCount = preparationPeople || req.pessoas || 0;
                const executionHours = cellText(order, "estdur") || (req.duracao ? String(req.duracao) : "");
                const status = order.status.trim().toUpperCase();
                const overdue = isOverduePm(order);
                const periodState = orderPeriodState(order);
                const periodDays = periodState.days === null ? "" : `${periodState.days} ${periodState.days === 1 ? "DIA" : "DIAS"}`;
                const periodHeadline = periodState.state === "overdue" ? `ATRASADA HÁ ${periodDays}`
                  : periodState.state === "within" ? "NO PRAZO"
                    : periodState.state === "future" ? `INICIA EM ${periodDays}`
                      : periodState.state === "finalized" ? "FINALIZADA" : "PRAZO NÃO INFORMADO";
                const periodStripeClass = periodState.state === "overdue" ? "bg-danger"
                  : periodState.state === "within" ? "bg-success"
                    : periodState.state === "future" ? "bg-info"
                      : periodState.state === "finalized" ? "bg-muted-foreground" : "bg-muted-foreground/60";
                const periodIcon = periodState.state === "overdue" ? <AlertCircle size={12} />
                  : periodState.state === "future" ? <CalendarDays size={12} /> : <CheckCircle2 size={12} />;
                const targetDate = localDate(cellText(order, "targcompdate")) || localDate(cellText(order, "targstartdate"));
                const targetDateLabel = targetDate ? dayMonthRange(targetDate, targetDate).start : "—";
                const description = cellText(order, "description").trim();
                const longDescription = cellText(order, "description_longdescription").trim();
                const location = [cellText(order, "location"), cellText(order, "assetnum")].filter(Boolean).join(" · ");
                const sent = bmaStatus[order.wonum];
                const badge = (sent && BMA_BADGES[sent.situacao])
                  || (order.planejamento_bma_importado ? BMA_BADGES.ja_planejada : undefined);
                const badgeClass = sent?.situacao === "erro" || sent?.situacao === "nao_encontrada"
                  ? "border-danger/30 bg-danger/10 text-danger"
                  : sent?.situacao === "pendente_planejador" ? "border-warning/30 bg-warning/10 text-warning"
                    : "border-success/30 bg-success/10 text-success";
                const detailedTitle = [order.wonum, activityMode(order).toUpperCase(), cellText(order, "description"), location,
                  `Período ${periodRange.start} a ${periodRange.end}`, `Data-alvo ${targetRange.start} a ${targetRange.end}`,
                  `Status ${order.status}`, `Duração ${executionHours || "não informada"} h`, `Pessoas ${peopleCount || "não informadas"}`,
                  badge?.[0],
                  ...preparation.map((row) => `${row.craft}: ${row.quantity} pessoa(s), ${row.hours} h`),
                ].filter(Boolean).join(" · ");
                return <div key={key} style={{
                  animationDelay: `${Math.min(index, 8) * 35}ms`,
                  background: "linear-gradient(128deg, rgb(var(--action-start)) 0%, rgb(var(--action-mid)) 54%, rgb(var(--action-end)) 100%)",
                  borderColor: "rgb(var(--accent))",
                  boxShadow: "0 0 0 1px rgb(var(--accent) / 0.7), 0 0 14px rgb(var(--accent) / 0.48), 0 8px 22px rgb(var(--action-shadow) / 0.22), 0 1px 0 rgb(var(--primary-foreground) / 0.24) inset",
                }} className={`pcm-activity-card relative w-full min-w-0 shrink-0 overflow-hidden rounded-[8px] border border-border px-2 py-1.5 ${missing.length ? "ring-1 ring-warning/70" : selected === key ? "ring-2 ring-primary/50" : ""} ${draggedOrderKey === key ? "scale-[.99] opacity-60" : ""}`}>
                  <span aria-hidden="true" className={`absolute inset-y-0 left-0 z-[2] w-1 ${periodStripeClass}`} />
                  <button type="button" draggable={!busy} onDragStart={(e) => drag(e, { ot: key })} onDragEnd={() => { activeDraggedOrder.current = ""; setDraggedOrderKey(""); clearDropTarget(); }}
                    onClick={() => { selectOrder(key); setEditorOpen(false); }} title={`${detailedTitle}${missing.length ? ` · Dados BMA ausentes: ${missing.join(", ")}` : ""}`}
                    className="pcm-card-main relative flex w-full min-w-0 flex-col gap-0.5 pr-7 text-left transition hover:bg-primary-foreground/10">
                    <span className="pcm-card-heading flex min-w-0 items-center gap-1">
                      <span className="pcm-card-wonum min-w-0 flex-1 truncate text-[11px] font-extrabold text-primary-foreground">{order.wonum}</span>
                      <span className="pcm-card-type shrink-0 rounded bg-info/10 px-1.5 py-0.5 text-[8px] font-bold text-info">{activityMode(order) === "pm" ? "PM" : "CM"}</span>
                      {overdue && <span className="shrink-0 rounded bg-danger/10 px-1.5 py-0.5 text-[8px] font-bold text-danger">ATRASADA</span>}
                      <span className={`inline-flex max-w-[28%] shrink-0 items-center gap-1 truncate rounded px-1.5 py-0.5 text-[8px] font-bold ${status === "WFSCH" ? "bg-warning/10 text-warning" : status === "WSCH" ? "bg-success/10 text-success" : ["COMP", "CLOSE", "CAN", "CANCELADA", "HISTEDIT"].includes(status) ? "bg-muted text-muted-foreground" : "bg-info/10 text-info"}`}
                        title={`Status da OT no BMA: ${order.status || "Não informado"}`}><Wrench size={10} />{order.status || "—"}</span>
                    </span>
                    <span className="pcm-card-description block truncate text-[9px] font-semibold leading-3 text-primary-foreground/90"
                      style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 1 }} title=""
                      onMouseEnter={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        const tooltipWidth = Math.min(400, window.innerWidth - 16);
                        const tooltipHeight = Math.min(360, window.innerHeight - 16);
                        const left = Math.max(8, Math.min(rect.left, window.innerWidth - tooltipWidth - 8));
                        const preferredTop = rect.bottom + 8;
                        const top = preferredTop + tooltipHeight <= window.innerHeight
                          ? preferredTop : Math.max(8, rect.top - tooltipHeight - 8);
                        setDescriptionTooltip({ description, longDescription, left, top });
                      }} onMouseLeave={() => setDescriptionTooltip(null)}>{description}</span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[7px] font-medium text-primary-foreground/85">
                      <span className="inline-flex shrink-0 items-center gap-1"><CalendarDays size={10} />{targetDateLabel}</span>
                      <span className="inline-flex shrink-0 items-center gap-1"><Clock3 size={10} />{executionHours ? `${executionHours} h` : "—"}</span>
                      <span className="inline-flex shrink-0 items-center gap-1"><UsersRound size={10} />{peopleCount || "—"}</span>
                      {periodState.state !== "within" && <span className="min-w-0 truncate font-bold text-accent">{periodIcon}{periodHeadline}</span>}
                      {missing.length > 0 && <span className="shrink-0 font-bold text-accent" title={`Dados ausentes: ${missing.join(", ")}`}>Preparação pendente</span>}
                    </span>
                    <span data-drag-ot={key} aria-label={`Arrastar ${order.wonum} para pessoa e dia`} title="Clique, segure e arraste até a célula de pessoa e dia"
                      onPointerDown={(e) => beginPointer(e, { ot: key, lote: checked.includes(key) ? checked : [key] })}
                      onPointerMove={movePointer} onPointerUp={finishPointer} onPointerCancel={cancelPointer}
                      onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={(e) => e.stopPropagation()}
                      className="pcm-card-drag absolute right-1 top-1 touch-none select-none cursor-grab rounded p-1 text-muted-foreground hover:bg-muted active:cursor-grabbing"><GripVertical size={16} /></span>
                  </button>
                  <button type="button" aria-label={`Editar OT ${order.wonum}`} title="Preparar / editar atividade"
                    className="pcm-card-edit absolute bottom-1 right-1 rounded p-1 text-primary hover:text-foreground" onClick={() => openEditor(key)}><Pencil size={16} /></button>
                </div>;
              })}
              {!visible.length && <p className="self-center px-3 text-sm text-muted-foreground">Nenhuma OT nesta seleção.</p>}
              {visible.length > limit && <button className="pcm-small-button min-h-9 w-full shrink-0" onClick={() => setLimit(limit + GALLERY_PAGE_SIZE)}>Mostrar mais OTs ({visible.length - limit})</button>}
            </div>
            </div>}
          </section>
            {descriptionTooltip && typeof document !== "undefined" && createPortal(
              <div role="tooltip" style={{ left: descriptionTooltip.left, top: descriptionTooltip.top }}
                className="pointer-events-none fixed z-[9999] max-h-[360px] w-[400px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-border bg-surface-elevated p-3 text-left text-foreground shadow-2xl">
                <p className="text-[9px] font-bold uppercase text-foreground">Descrição</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed">{descriptionTooltip.description}</p>
                {!!descriptionTooltip.longDescription && <>
                  <p className="mt-3 text-[9px] font-bold uppercase text-muted-foreground">Descrição longa</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed">{descriptionTooltip.longDescription}</p>
                </>}
              </div>, document.body)}
            {editorOpen && <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 p-3 sm:p-8" role="dialog" aria-modal="true" aria-label="Preparação e edição da atividade"
              onKeyDown={(e) => { if (e.key === "Escape") setEditorOpen(false); }}>
            <section className="pcm-panel mx-auto max-w-4xl space-y-4 p-5" id="activity-editor">
              <div className="flex items-center justify-between gap-3"><h2 className="pcm-title">Preparação e edição da atividade</h2>
                <button type="button" aria-label="Fechar edição da atividade" className="pcm-small-button" onClick={() => setEditorOpen(false)}><X size={16} /></button></div>
              {!currentOrder || !requirement ? <p className="py-10 text-sm text-slate-400">Selecione uma OT. Preencha os requisitos e arraste para um integrante/dia, ou aloque pelo formulário.</p> : <>
                <h3 className="text-sm font-semibold text-sky-200">{currentOrder.wonum} · {cellText(currentOrder, "description")}</h3>
                {selectedPlacement && <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-100">
                  <p>OT já posicionada: {plan.pessoas.find((p) => p.id === selectedPlacement.executante)?.nome} · {formatPlanningDate(selectedPlacement.dia)}. Complete os dados para contabilizar as horas e liberar a confirmação.</p>
                </div>}
                <p className="text-xs text-slate-500">BMA: duração {cellText(currentOrder, "estdur") || "não informada"} h · HH estimado {cellText(currentOrder, "estlabhrs") || "não informado"}. Duração não é HH: 4 h × 2 pessoas = 8 HH. Requisitos abaixo são preparação local.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="text-xs text-slate-400">Duração total (h por pessoa)<input className={`${input} mt-1`} type="number" min=".01" max="1000" step=".25" value={requirement.duracao ?? ""} onChange={(e) => editRequirement({ duracao: e.target.value ? Number(e.target.value) : null })} /></label>
                  <div className="text-xs text-slate-400">Pessoas simultâneas<output className={`${input} mt-1 block`} aria-label="Pessoas simultâneas">{members.length} selecionada(s) · BMA: {plannedLabor(currentOrder).map((r) => r.quantity).filter(Boolean).join(" + ") || "não informado"}</output></div>
                  <label className="text-xs text-slate-400">Prioridade<select className={`${input} mt-1`} value={requirement.prioridade} onChange={(e) => editRequirement({ prioridade: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p} {p === 1 ? "· mais alta" : ""}</option>)}</select></label>
                </div>
                <label className="block text-xs text-slate-400">Especialidade (informação)
                  <select className={`${input} mt-1`} value={requirement.todas_especialidades ? "todos" : requirement.funcao ? JSON.stringify([requirement.orgid, requirement.funcao]) : ""} onChange={(e) => {
                    if (e.target.value === "todos") {
                      editRequirement({ todas_especialidades: true, orgid: "", funcao: "" });
                      return;
                    }
                    const craft = crafts.find(([key]) => key === e.target.value);
                    const person = plan.pessoas.find((p) => JSON.stringify([p.orgid, p.funcao]) === craft?.[0]);
                    editRequirement({ todas_especialidades: false, orgid: person?.orgid ?? "", funcao: person?.funcao ?? "" });
                  }}><option value="">Selecione (não inferida)</option><option value="todos">Todos — qualquer especialidade da equipe</option>{crafts.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
                </label>
                <div className="border-t border-white/10 pt-4">
                  <h3 className="text-sm font-semibold text-white">{blockId ? "Editar bloco selecionado" : "Preparar atividade"}</h3>
                  <div className="my-3 grid gap-3 sm:grid-cols-2">
                    {blockId ? <><label className="text-xs text-slate-400">Dia<select className={`${input} mt-1`} value={day} onChange={(e) => setDay(e.target.value)}>{days.map((d) => <option key={d} value={d}>{formatPlanningDate(d)}</option>)}</select></label>
                    <label className="text-xs text-slate-400">Horas da atividade neste dia<input className={`${input} mt-1`} type="number" min=".01" max="1000" step=".25" value={hours} onChange={(e) => setHours(e.target.value)} /></label></>
                      : <p className="sm:col-span-2 text-xs text-slate-400">O dia e o executante serão definidos ao arrastar a OT para a célula correspondente no cronograma.</p>}
                  </div>
                  <p className="mb-2 text-xs text-slate-500">A quantidade simultânea acompanha os executantes selecionados. O dia do arraste inicia o planejamento; horas restantes podem avançar para os dias seguintes da mesma semana.</p>
                  <div className="grid gap-2 sm:grid-cols-2">{plan.pessoas.map((p) =>
                    <label key={p.id} className="flex gap-2 text-xs text-slate-300"><input type="checkbox" aria-label={`Executante ${p.nome}`} checked={members.includes(p.id)} onChange={(e) => {
                      const next = e.target.checked ? [...members, p.id] : members.filter((m) => m !== p.id);
                      setMembers(next);
                      if (!plan.blocos.some((b) => b.ot === selected)) editRequirement({ pessoas: next.length || null });
                    }} /> {p.nome} · {availableDay(plan, p.id, day) ? `${formatNumber(weeklyBalance(plan, p.id, day).remaining)} h de saldo semanal` : "Indisponível"}</label>)}</div>
                  <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={manualBlock} className="pcm-primary-button">{blockId ? "Aplicar edição do bloco" : selectedPlacement ? "Aplicar no cronograma" : "Fechar preparação"}</button>
                    {blockId && <button className="pcm-small-button" onClick={() => { setBlockId(""); setMembers([]); setHours(""); }}>Cancelar edição</button>}
                    {blockId && <button className="pcm-small-button text-rose-300" onClick={() => {
                      edit({ ...plan, blocos: plan.blocos.filter((b) => b.id !== blockId) }); setBlockId(""); setMembers([]); setHours("");
                    }}>Remover bloco</button>}
                    <button type="button" onClick={() => postpone(selected)} className="pcm-small-button text-amber-300">Retirar OT para reencaixe</button></div>
                </div>
                <details><summary className="cursor-pointer text-xs text-sky-300">Instruções e dados originais do BMA</summary><div className="mt-3"><OrderDetails order={currentOrder} /></div></details>
              </>}
            </section></div>}
          {scheduleViewMode !== "list" && <section id="integrated-schedule" className="relative flex min-h-0 min-w-0 flex-1 flex-col rounded-[8px] border border-border bg-surface p-3" aria-label={scheduleViewMode === "grid" ? "Cronograma de execução por executante e data" : scheduleViewMode === "load" ? "Carga por executante e data" : "Equipe por especialidade"}>
            <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-2">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  {scheduleViewMode === "grid" ? <CalendarDays size={16} className="text-primary" /> : scheduleViewMode === "load" ? <Gauge size={16} className="text-primary" /> : <UsersRound size={16} className="text-primary" />}
                  {scheduleViewMode === "grid" ? "Cronograma de execução · Executantes × Datas" : scheduleViewMode === "load" ? "Carga de trabalho · Executantes × Datas" : "Equipe · Agrupada por especialidade"}
                </h2>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{scheduleViewMode === "grid" ? "Arraste as OTs da carteira para a célula do executante e do dia." : scheduleViewMode === "load" ? "Consulte a ocupação diária sem alterar as alocações." : "Consulte os executantes agrupados por especialidade."}</p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                <div role="tablist" aria-label="Visualização do cronograma" className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-surface-elevated p-1">
                  <button type="button" role="tab" aria-selected={scheduleViewMode === "grid"} onClick={() => setScheduleViewMode("grid")}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2 py-1 text-[10px] font-semibold ${scheduleViewMode === "grid" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
                    <CalendarDays size={13} />Visão Cronograma
                  </button>
                  <button type="button" role="tab" aria-selected={scheduleViewMode === "load"} onClick={() => setScheduleViewMode("load")}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2 py-1 text-[10px] font-semibold ${scheduleViewMode === "load" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
                    <Gauge size={13} />Visão Carga
                  </button>
                  <button type="button" role="tab" aria-selected={scheduleViewMode === "team"} onClick={() => setScheduleViewMode("team")}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2 py-1 text-[10px] font-semibold ${scheduleViewMode === "team" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
                    <UsersRound size={13} />Visão Equipe
                  </button>
                </div>
                <button type="button" className="pcm-small-button min-h-8 px-2 py-1" aria-label="Filtrar executantes" aria-haspopup="dialog"
                  aria-expanded={executantFilterDialogOpen} onClick={openExecutantFilters}><UsersRound size={13} />Executantes{activeExecutantFilterCount ? ` · ${executantFilter?.length ?? 0}` : ""}</button>
                <button type="button" className="pcm-small-button min-h-8 px-2 py-1" aria-label="Filtrar OTs" aria-haspopup="dialog"
                  aria-expanded={orderFilterDialogOpen} onClick={openOrderFilters}><SlidersHorizontal size={13} />Filtros{activeOrderFilterCount ? ` · ${activeOrderFilterCount}` : ""}</button>
              </div>
            </header>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[9px] text-muted-foreground" aria-label="Legenda do cronograma">
              <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-primary" />Planejada</span>
              <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-success" />Em execução</span>
              <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-danger" />Atrasada</span>
              <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-warning" />Atenção</span>
              <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-muted-foreground" />Indisponível</span>
            </div>
            {highlightedOrder && <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300" aria-label={`Legenda de datas para OT ${highlightedOrder.wonum}`}>
              <span className="font-medium text-white">OT {highlightedOrder.wonum}</span>
              <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border border-emerald-300 bg-emerald-400/20" /> Data-alvo</span>
              <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border border-sky-300 bg-sky-400/15" /> Dentro da janela</span>
              <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border border-rose-300 bg-rose-400/15" /> Fora da janela</span>
              <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border-2 border-danger bg-danger/15" /> Atraso permitido</span>
              <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border border-white/20 bg-white/10" /> Indisponível</span>
            </div>}
            <div className="relative flex min-h-0 flex-1 px-8">
              <button type="button" className="pcm-scroll-control absolute left-0 top-16 z-40" aria-label="Rolar cronograma para a esquerda"
                disabled={!scheduleEdges.left} onClick={() => scheduleScroll.current?.scrollBy({ left: -400, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}><ChevronLeft size={18} /></button>
              <button type="button" className="pcm-scroll-control absolute right-0 top-16 z-40" aria-label="Rolar cronograma para a direita"
                disabled={!scheduleEdges.right} onClick={() => scheduleScroll.current?.scrollBy({ left: 400, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}><ChevronRight size={18} /></button>
            <div id="schedule-scroll" ref={scheduleScroll} onScroll={updateScheduleEdges} tabIndex={0} aria-label="Rolagem do cronograma" className={`min-h-0 max-h-[calc(100vh-22rem)] min-w-0 flex-1 overflow-auto overscroll-contain xl:max-h-[calc(100vh-20rem)] ${scheduleEdges.right ? 'pcm-scroll-fade' : ''}`}>
              {scheduleViewMode === "grid" && <table className="w-full min-w-max border-separate border-spacing-0 text-left text-[10px] text-foreground">
                <thead className="sticky top-0 z-30 bg-surface"><tr>
                  <th className="sticky left-0 top-0 z-50 w-[220px] min-w-[220px] border-b border-border bg-surface p-2 text-left">Executante</th>
                  <th className="sticky left-[220px] top-0 z-40 w-[120px] min-w-[120px] border-b border-border bg-surface p-2 text-left">Carga (h)</th>
                  {days.map((targetDay) => {
                    const availableHours = filteredExecutants.reduce((sum, person) => {
                      const shift = personDailyShift(person, targetDay, plan, assignmentCalendar);
                      return sum + (availableDay(plan, person.id, targetDay) && shift !== "F" && shift !== "X" ? 8 : 0);
                    }, 0);
                    return <th key={targetDay} data-day={targetDay} className="sticky top-0 z-30 min-w-[145px] border-b border-border bg-surface p-2 text-center">
                      <strong className="block text-[10px] text-foreground">{planningWeekday(targetDay)} {formatPlanningDate(targetDay)}</strong>
                      <span className="text-[9px] text-muted-foreground">{formatNumber(availableHours)} h</span>
                    </th>;
                  })}
                </tr></thead>
                <tbody>
                  {visibleExecutants.map((person) => {
                    const occupancy = personOccupancy.get(person.id) ?? { capacity: 0, occupied: 0, percentage: 0 };
                    return <tr key={person.id}>
                      <th scope="row" className="sticky left-0 z-20 w-[220px] min-w-[220px] border-b border-border bg-surface-elevated p-2 text-left">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{personInitials(person.nome)}</span>
                          <span className="min-w-0"><strong title={person.nome} className="block truncate text-[10px] text-foreground">{person.nome}</strong>
                            <span title={person.funcao_descricao} className="block truncate text-[9px] font-normal text-muted-foreground">{person.funcao_descricao}</span></span>
                        </div>
                      </th>
                      <td className="sticky left-[220px] z-10 w-[120px] min-w-[120px] border-b border-border bg-surface-elevated px-2 py-1.5" title={`${formatNumber(occupancy.occupied)} h alocadas de ${formatNumber(occupancy.capacity)} h de capacidade`}>
                        <div className="flex items-center justify-between gap-1 text-[9px] tabular-nums"><strong className="text-foreground">{formatNumber(occupancy.occupied)} / {formatNumber(occupancy.capacity)} h</strong><span className="text-muted-foreground">{occupancy.percentage}%</span></div>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full ${occupancy.percentage > 100 ? "bg-danger" : "bg-primary"}`} style={{ width: `${Math.min(100, occupancy.percentage)}%` }} /></span>
                      </td>
                      {days.map((targetDay) => renderScheduleCell(person, targetDay))}
                    </tr>;
                  })}
                  {!visibleExecutants.length && <tr><td colSpan={days.length + 2} className="p-8 text-center text-xs text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr>}
                  <tr><th colSpan={2} className="sticky bottom-0 left-0 z-40 min-w-[340px] border-t border-border bg-surface p-2 text-left font-bold">Totais por dia</th>{days.map(renderDailySummaryCell)}</tr>
                </tbody>
              </table>}
              {scheduleViewMode === "load" && <table className="w-full min-w-max border-separate border-spacing-0 text-left text-[10px] text-foreground">
                <thead className="sticky top-0 z-30 bg-surface"><tr>
                  <th className="sticky left-0 top-0 z-50 w-[220px] min-w-[220px] border-b border-border bg-surface p-2 text-left">Executante</th>
                  <th className="sticky left-[220px] top-0 z-40 w-[120px] min-w-[120px] border-b border-border bg-surface p-2 text-left">Carga do período</th>
                  {days.map((targetDay) => {
                    const dayCapacity = filteredExecutants.reduce((sum, person) => {
                      const shift = personDailyShift(person, targetDay, plan, assignmentCalendar);
                      return sum + (availableDay(plan, person.id, targetDay) && shift !== "F" && shift !== "X" ? 8 : 0);
                    }, 0);
                    return <th key={targetDay} className="sticky top-0 z-30 min-w-[145px] border-b border-border bg-surface p-2 text-center">
                      <strong className="block text-[10px] text-foreground">{planningWeekday(targetDay)} {formatPlanningDate(targetDay)}</strong><span className="text-[9px] text-muted-foreground">{formatNumber(dayCapacity)} h</span>
                    </th>;
                  })}
                </tr></thead>
                <tbody>
                  {visibleExecutants.map((person) => {
                    const occupancy = personOccupancy.get(person.id) ?? { capacity: 0, occupied: 0, percentage: 0 };
                    return <tr key={person.id}>
                      <th scope="row" className="sticky left-0 z-20 w-[220px] min-w-[220px] border-b border-border bg-surface-elevated p-2 text-left">
                        <div className="flex min-w-0 items-center gap-2"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{personInitials(person.nome)}</span>
                          <span className="min-w-0"><strong className="block truncate text-[10px] text-foreground">{person.nome}</strong><span className="block truncate text-[9px] text-muted-foreground">{person.funcao_descricao}</span></span></div>
                      </th>
                      <td className="sticky left-[220px] z-10 w-[120px] min-w-[120px] border-b border-border bg-surface-elevated px-2 py-1.5">
                        <strong className="block text-[9px] tabular-nums text-foreground">{formatNumber(occupancy.occupied)} / {formatNumber(occupancy.capacity)} h</strong>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full ${occupancy.percentage > 100 ? "bg-danger" : "bg-primary"}`} style={{ width: `${Math.min(100, occupancy.percentage)}%` }} /></span>
                      </td>
                      {days.map((targetDay) => renderLoadCell(person, targetDay))}
                    </tr>;
                  })}
                  {!visibleExecutants.length && <tr><td colSpan={days.length + 2} className="p-8 text-center text-xs text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr>}
                  <tr><th colSpan={2} className="sticky bottom-0 left-0 z-40 min-w-[340px] border-t border-border bg-surface p-2 text-left font-bold">Totais por dia</th>{days.map(renderDailySummaryCell)}</tr>
                </tbody>
              </table>}
              {scheduleViewMode === "team" && <div className="grid min-w-0 grid-cols-1 gap-3 p-1 xl:grid-cols-2 2xl:grid-cols-3">
                {teamViewGroups.map(([specialty, people]) => {
                  const capacity = people.reduce((sum, person) => sum + (personOccupancy.get(person.id)?.capacity ?? 0), 0);
                  const occupied = people.reduce((sum, person) => sum + (personOccupancy.get(person.id)?.occupied ?? 0), 0);
                  const percentage = capacity ? occupied / capacity * 100 : 0;
                  return <section key={specialty} className="min-w-0 overflow-hidden rounded-lg border border-border bg-surface-elevated">
                    <header className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
                      <div className="min-w-0"><h3 className="truncate text-xs font-bold text-foreground">{specialty}</h3><span className="text-[9px] text-muted-foreground">{people.length} executante(s)</span></div>
                      <strong className="shrink-0 text-[10px] tabular-nums text-foreground">{formatNumber(occupied)} / {formatNumber(capacity)} h</strong>
                    </header>
                    <ul className="divide-y divide-border px-3">
                      {people.map((person) => {
                        const occupancy = personOccupancy.get(person.id) ?? { capacity: 0, occupied: 0, percentage: 0 };
                        return <li key={person.id} className="flex min-w-0 items-center gap-2 py-2">
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">{personInitials(person.nome)}</span>
                          <span className="min-w-0 flex-1"><strong className="block truncate text-[10px] text-foreground">{person.nome}</strong><span className="text-[9px] text-muted-foreground">{formatNumber(occupancy.occupied)} / {formatNumber(occupancy.capacity)} h</span></span>
                          <span className="shrink-0 text-[10px] font-semibold tabular-nums text-muted-foreground">{occupancy.percentage}%</span>
                        </li>;
                      })}
                    </ul>
                    <div className="mx-3 mb-3 h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full ${percentage > 100 ? "bg-danger" : "bg-primary"}`} style={{ width: `${Math.min(100, percentage)}%` }} /></div>
                  </section>;
                })}
                {!teamViewGroups.length && <p className="col-span-full rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">Nenhum executante corresponde aos filtros.</p>}
              </div>}
            </div>
            </div>
          </section>}
          {scheduleViewMode === "list" && <section id="allocation-list" className="flex h-[calc(100vh-19rem)] min-h-[400px] min-w-0 flex-col overflow-hidden rounded-[8px] border border-border bg-surface p-3 xl:h-[calc(100vh-11rem)]" aria-label="Lista de ordens para atribuir">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-foreground"><List size={16} className="text-primary" />Ordens para atribuir</h2>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{listVisibleOrders.length} OT(s) · selecione data e executante disponível</p>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
              <table className="w-full min-w-[900px] border-separate border-spacing-0 text-left text-[10px] text-foreground">
                <thead className="sticky top-0 z-20 bg-surface">
                  <tr>
                    <th className="min-w-[300px] border-b border-border bg-surface px-3 py-2">Ordem de trabalho</th>
                    <th className="min-w-[190px] border-b border-border bg-surface px-3 py-2">Prazo e data-alvo</th>
                    <th className="min-w-[190px] border-b border-border bg-surface px-3 py-2">Dia</th>
                    <th className="min-w-[220px] border-b border-border bg-surface px-3 py-2">Executante disponível</th>
                  </tr>
                </thead>
                <tbody>
                  {listVisibleOrders.map((order) => {
                    const key = orderKey(order);
                    const period = orderPeriodState(order);
                    const targetRange = dayMonthRange(cellText(order, "targstartdate"), cellText(order, "targcompdate"));
                    const targetWindow = targetDateWindow(order, plan);
                    const targetLabel = targetWindow === "within" ? "Alvo no período"
                      : targetWindow === "after" ? "Antecipável"
                        : targetWindow === "before" ? "Alvo anterior ao período" : "Sem data-alvo";
                    const periodLabel = period.state === "overdue" ? "Atrasada"
                      : period.state === "within" ? "No prazo"
                        : period.state === "future" ? "Inicia depois" : "Prazo não informado";
                    const specialtyLabel = orderSpecialties(order, plan.requisitos[key]).map((specialty) => specialty.code).filter(Boolean).join(", ") || "Sem especialidade";
                    const existingBlocks = plan.blocos.filter((block) => block.ot === key)
                      .sort((left, right) => left.dia.localeCompare(right.dia) || left.inicio - right.inicio);
                    const existingPlacement = plan.posicionamentos?.find((placement) => placement.ot === key);
                    const hasExistingAssignment = existingBlocks.length > 0 || !!existingPlacement;
                    const draft = listAssignmentDrafts[key] ?? {
                      day: existingPlacement?.dia ?? existingBlocks[0]?.dia ?? "",
                      personId: existingPlacement?.executante ?? existingBlocks[0]?.executantes[0] ?? "",
                    };
                    const peopleAvailableOnDay = (targetDay: string) => plan.pessoas.filter((person) => {
                      const shift = personDailyShift(person, targetDay, plan, assignmentCalendar);
                      return availableDay(plan, person.id, targetDay) && shift !== "F" && shift !== "X";
                    });
                    const eligibleDays = days.filter((targetDay) => !activityDateConstraintError(order, targetDay)
                      && peopleAvailableOnDay(targetDay).length > 0);
                    const selectedDay = eligibleDays.includes(draft.day) ? draft.day : "";
                    const eligiblePeople = selectedDay ? peopleAvailableOnDay(selectedDay) : [];
                    const selectedPerson = eligiblePeople.some((person) => person.id === draft.personId) ? draft.personId : "";
                    return <tr key={key} className="align-middle hover:bg-primary/[0.03]">
                      <td className="border-b border-border px-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <strong className="shrink-0 text-[11px] font-extrabold text-foreground">{order.wonum}</strong>
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[8px] font-bold text-primary">{activityCategory(order).toUpperCase()}</span>
                          <span className="min-w-0 truncate rounded bg-surface-elevated px-1.5 py-0.5 text-[8px] text-muted-foreground">{order.status || "Sem status"}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[10px] font-medium text-foreground">{cellText(order, "description") || "Sem descrição"}</p>
                        <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{specialtyLabel}</p>
                      </td>
                      <td className="border-b border-border px-3 py-2.5">
                        <span className={`block text-[9px] font-semibold ${period.state === "overdue" ? "text-danger" : period.state === "future" ? "text-info" : "text-muted-foreground"}`}>{periodLabel}</span>
                        <span className="mt-1 block text-[9px] text-foreground">Alvo {targetRange.start === targetRange.end ? targetRange.start : `${targetRange.start}–${targetRange.end}`}</span>
                        <span className="mt-0.5 block text-[8px] text-muted-foreground">{targetLabel}</span>
                      </td>
                      <td className="border-b border-border px-3 py-2.5">
                        <select className="h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                          aria-label={`Data para OT ${order.wonum}`} value={selectedDay} disabled={!eligibleDays.length}
                          onChange={(event) => {
                            const nextDay = event.target.value;
                            if (!nextDay && hasExistingAssignment) return;
                            const nextPersonId = nextDay && selectedPerson
                              && peopleAvailableOnDay(nextDay).some((person) => person.id === selectedPerson) ? selectedPerson : "";
                            setListAssignmentDrafts((current) => ({ ...current, [key]: { day: nextDay, personId: nextPersonId } }));
                            if (nextDay && nextPersonId) assignBatch(nextPersonId, [key], nextDay, existingBlocks.length === 0, undefined, hasExistingAssignment);
                          }}>
                          <option value="">{eligibleDays.length ? "Selecione uma data" : "Sem datas disponíveis"}</option>
                          {eligibleDays.map((targetDay) => <option key={targetDay} value={targetDay}>{planningWeekday(targetDay)} · {formatPlanningDate(targetDay)}</option>)}
                        </select>
                      </td>
                      <td className="border-b border-border px-3 py-2.5">
                        <select className="h-9 w-full rounded border border-border bg-surface-elevated px-2 text-[10px] text-foreground"
                          aria-label={`Executante para OT ${order.wonum}`} value={selectedPerson} disabled={!selectedDay || !eligiblePeople.length}
                          onChange={(event) => {
                            const personId = event.target.value;
                            if (!personId) {
                              if (!hasExistingAssignment) setListAssignmentDrafts((current) => ({
                                ...current, [key]: { day: selectedDay, personId: "" },
                              }));
                              return;
                            }
                            setListAssignmentDrafts((current) => ({ ...current, [key]: { day: selectedDay, personId } }));
                            assignBatch(personId, [key], selectedDay, existingBlocks.length === 0, undefined, hasExistingAssignment);
                          }}>
                          <option value="">{selectedDay ? "Selecione um executante" : "Selecione primeiro o dia"}</option>
                          {eligiblePeople.map((person) => <option key={person.id} value={person.id}>{person.nome}</option>)}
                        </select>
                      </td>
                    </tr>;
                  })}
                  {!listVisibleOrders.length && <tr><td colSpan={4} className="p-8 text-center text-xs text-muted-foreground">
                    {listBaseOrders.length ? "Nenhuma OT corresponde aos filtros atuais." : "Não há OTs pendentes para atribuir."}
                  </td></tr>}
                </tbody>
              </table>
            </div>
          </section>}
          </div>
        </fieldset>
        {workflowStep === 3 && plan && <footer className="fixed inset-x-3 bottom-2 z-30 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-elevated/95 px-3 py-2 shadow-lg backdrop-blur lg:inset-x-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            <span>{pendingAllocationCount} OTs pendentes</span><i className="hidden size-1 rounded-full bg-muted-foreground sm:block" />
            <span>{formatNumber(selectedLoadHours)} H+H para alocar</span><i className="hidden size-1 rounded-full bg-muted-foreground sm:block" />
            <span>{formatNumber(availableCapacityHours)} H+H disponíveis</span><i className="hidden size-1 rounded-full bg-muted-foreground sm:block" />
            <span>{plan.pessoas.length} executantes</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className="pcm-small-button min-h-9" disabled={busy} onClick={() => navigateWorkflow(2)}>
              <ChevronLeft size={14} />Voltar à seleção
            </button>
            <button type="button" className="pcm-small-button min-h-9" aria-pressed={scheduleViewMode === "list"}
              aria-label={scheduleViewMode === "list" ? "Voltar para visão cronograma" : "Ativar modo lista"}
              title={scheduleViewMode === "list" ? "Voltar para visão cronograma" : "Abrir lista de OTs"}
              onClick={() => setScheduleViewMode((mode) => mode === "list" ? "grid" : "list")}>
              {scheduleViewMode === "list" ? <CalendarDays size={14} /> : <List size={14} />}
              {scheduleViewMode === "list" ? "Visão Cronograma" : "Modo Lista"}
            </button>
            <button type="button" className="pcm-small-button min-h-9" disabled={busy || !dirty} onClick={() => void save()}>
              <Save size={14} />{plan.status === "rascunho" ? "Salvar rascunho" : "Salvar alterações"}
            </button>
            <button type="button" className="pcm-primary-button min-h-10 bg-success text-white hover:bg-success/90" disabled={busy || !hasAnyAllocation}
              onClick={() => void confirmPlanning()}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}Confirmar planejamento<ArrowRight size={14} />
            </button>
          </div>
        </footer>}
        {!!suggestions.length && <details open className="pcm-panel p-4"><summary className="cursor-pointer text-sm text-amber-200">Pendências da última distribuição / sugestão ({suggestions.length})</summary><ul className="mt-3 max-h-60 space-y-1 overflow-y-auto text-xs text-slate-400">{suggestions.map((s, i) => <li key={i}>{s}</li>)}</ul></details>}
        </div>
        {workflowStep === 4 && plan && <section className="flex min-h-0 flex-1 flex-col gap-2" aria-label="Central de documentos do planejamento">
          <PlanningDocumentsCenter plan={plan} snapshot={change(plan)} pdfReady={pdfReady} busy={busy || Boolean(bmaMonitorId)}
            onDownload={downloadPdf} onGeneratePdf={createPdf}
            onPublishPeople={(personIds) => publishPlanningToSharePoint(personIds, false)} />
          <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border pt-2">
            <WorkflowNavigationButton type="button" direction="back" label="Voltar à distribuição" onClick={returnToScheduleBoard} />
            <button type="button" className="pcm-small-button" disabled={busy || !hasAnyAllocation} onClick={createPdf}><Download size={15} /> Gerar PDF novamente</button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <WorkflowNavigationButton type="button" direction="next" label="Continuar para envio ao BMA" onClick={() => navigateWorkflow(5)} />
            </div>
          </footer>
        </section>}
        {workflowStep === 5 && <section className="w-full space-y-4 border-t border-border py-6" aria-labelledby="bma-step-title">
          <div className="flex items-start gap-3"><Send className="mt-1 text-sky-300" /><div><h2 id="bma-step-title" className="text-xl font-semibold text-white">Enviar planejamento ao BMA</h2><p className="mt-1 text-sm text-slate-300">O envio é executado no BMA e pode levar alguns minutos. Acompanhe o progresso para evitar repetir a operação.</p></div></div>
          {bmaSendSummaryPanel}
          {bmaSendFinished && <p role="status" className="text-sm text-emerald-200">A operação do BMA terminou. Use “Enviar e-mail” para gerar os PDFs, criar as pastas necessárias e publicar os cronogramas no SharePoint.</p>}
          <p className="text-sm text-slate-300">O botão gera os PDFs, verifica e cria a estrutura por ano, mês e semana e envia os arquivos ao SharePoint sem duplicar nem sobrescrever revisões existentes.</p>
          <div className="flex flex-wrap gap-3">
            <WorkflowNavigationButton type="button" direction="back" label="Voltar ao PDF" disabled={busy} onClick={() => navigateWorkflow(4)} />
            <button type="button" className="pcm-primary-button" disabled={busy || !hasPlannedPm} onClick={() => void sendPlanningToBma()}><Send size={15} /> Enviar ao BMA</button>
            <button type="button" className="pcm-primary-button" disabled={busy || !hasAnyAllocation}
              onClick={() => void publishPlanningToSharePoint()}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Send size={15} />}
              {busy ? "Criando pastas e enviando PDFs..." : "Enviar e-mail"}
            </button>
          </div>
        </section>}
        {workflowStep === 6 && <section className="w-full space-y-4 border-t border-border py-6" aria-labelledby="finish-step-title">
          <div className="flex items-start gap-3"><CheckCircle2 size={22} className="mt-1 text-emerald-300" aria-hidden="true" /><div><h2 id="finish-step-title" className="text-xl font-semibold text-foreground">Planejamento finalizado</h2><p className="mt-1 text-sm text-muted-foreground">Os cronogramas foram publicados no SharePoint{sharePointLocation ? ` em ${sharePointLocation}` : ""}. O Power Automate poderá detectar os arquivos e enviar aos usuários configurados.</p></div></div>
          <Link href="/" className="pcm-small-button" onClick={(event) => {
            if (!unsavedPlan.current) return;
            event.preventDefault();
            void saveAndNavigate("/");
          }}><ArrowRight size={15} /> Finalizar e voltar ao início</Link>
        </section>}
      </>}
      {handleDragging && <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-primary/40 bg-surface-elevated px-5 py-3 text-sm text-foreground shadow-xl">Arrastando OT · solte na célula do executante e dia</div>}
      {bmaMonitorId && <div role="dialog" aria-modal="true" aria-labelledby="bma-progress-title" className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-4">
        <section className={`pcm-panel max-h-[90vh] w-full ${bmaMonitor?.mode === "planning_import" || bmaMonitor?.mode === "planning_send" ? "max-w-6xl" : "max-w-lg"} space-y-5 overflow-y-auto p-5`}>
          <div className="flex items-start gap-3">
            {bmaMonitorError || bmaMonitor?.status === "failed" ? <AlertCircle size={21} className="mt-0.5 shrink-0 text-rose-300" />
              : bmaMonitor?.progress === 100 ? <CheckCircle2 size={21} className="mt-0.5 shrink-0 text-emerald-300" />
                : <LoaderCircle size={21} className="mt-0.5 shrink-0 animate-spin text-sky-300" />}
            <div className="min-w-0 flex-1">
              <h2 id="bma-progress-title" className="text-base font-semibold text-white">{bmaMonitor?.mode === "sharepoint_publish"
                ? bmaMonitorError || bmaMonitor.status === "failed" ? "Publicação no SharePoint interrompida" : "Publicar cronogramas no SharePoint"
                : bmaMonitor?.mode === "planning_import"
                  ? bmaMonitorError || bmaMonitor?.status === "failed" ? "Importação do BMA interrompida" : "Importar planejamento do BMA"
                  : bmaMonitor?.mode === "open_ot"
                    ? bmaMonitorError || bmaMonitor.status === "failed" ? "Não foi possível abrir a OT" : `Abrir OT ${bmaMonitor.current_wonum ?? ""} no BMA`
                    : bmaMonitorError || bmaMonitor?.status === "failed" ? "Envio ao BMA interrompido" : "Enviar planejamento ao BMA"}</h2>
              <p role="status" className="mt-1 text-sm text-slate-300">{bmaMonitorError || bmaMonitor?.message || (bmaMonitor?.mode === "sharepoint_publish" ? "Preparando publicação..." : "Abrindo BMA...")}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={bmaMonitor?.mode === "sharepoint_publish" ? "Progresso da publicação no SharePoint" : "Progresso da leitura no BMA"} aria-valuenow={bmaMonitor?.progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-sky-400 transition-[width] duration-500" style={{ width: `${bmaMonitor?.progress ?? 0}%` }} />
            </div>
            <span className="w-10 text-right text-xs tabular-nums text-slate-300">{bmaMonitor?.progress ?? 0}%</span>
          </div>
          {bmaMonitor?.mode === "sharepoint_publish" && bmaMonitor.sharepoint_result && <dl className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Destino</dt><dd className="mt-1 text-lg font-semibold text-white">{bmaMonitor.sharepoint_result.pasta}</dd></div>
            <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">PDFs individuais</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-white">{bmaMonitor.sharepoint_result.pessoais.length}</dd></div>
            <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">PDF geral</dt><dd className="mt-1 truncate font-semibold text-white" title={bmaMonitor.sharepoint_result.geral.arquivo}>{bmaMonitor.sharepoint_result.geral.arquivo}</dd></div>
          </dl>}
          {bmaMonitor?.mode === "planning_send" && <>
            <dl className="grid grid-cols-3 gap-2 text-center text-xs lg:grid-cols-6">
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Processadas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-white">{bmaMonitor.processadas ?? 0}/{bmaMonitor.queue_total ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Planejadas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-emerald-200">{bmaMonitor.planejadas ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Revisão necessária</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-amber-200">{bmaMonitor.pendentes ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Com erro</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-rose-300">{bmaMonitor.com_erro ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Encerradas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-sky-200">{bmaMonitor.encerradas ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Interrompidas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-300">{bmaMonitor.interrompidas ?? 0}</dd></div>
            </dl>
            {!!bmaMonitor.resultados?.some((r) => r.situacao_consulta === "encerrada") && <ul className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-emerald-400/20 p-2 text-xs text-emerald-200">
              {bmaMonitor.resultados.filter((r) => r.situacao_consulta === "encerrada").map((r) => <li key={r.numero_ot}>
                <strong>{r.numero_ot}</strong>: SEM NECESSIDADE DE PLANEJAMENTO ({r.status})</li>)}
            </ul>}
            {!!bmaMonitor.resultados?.some((r) => r.erro && !["encerrada", "interrompida"].includes(r.situacao_consulta)) && <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-white/10 p-2 text-xs">
              {bmaMonitor.resultados.filter((r) => r.erro && !["encerrada", "interrompida"].includes(r.situacao_consulta)).map((r) => <li key={r.numero_ot} className={["planejada", "ja_planejada"].includes(r.situacao_consulta) ? "text-sky-200" : r.situacao_consulta === "pendente_planejador" ? "text-amber-200" : "text-rose-200"}>
                <strong>{r.numero_ot}</strong>: {r.erro}</li>)}
            </ul>}
            {!!bmaMonitor.resultados?.some((result) => result.situacao_consulta === "pendente_planejador" && result.requisitos_mao_de_obra?.length) &&
              <div className="space-y-3">
                {bmaMonitor.resultados.filter((result) => result.situacao_consulta === "pendente_planejador" && result.requisitos_mao_de_obra?.length)
                  .map((result) => {
                    const order = plan?.ordens.find((item) => item.wonum === result.numero_ot);
                    const key = order ? orderKey(order) : "";
                    const blocks = plan?.blocos.filter((block) => block.ot === key) ?? [];
                    const assignedCount = Math.max(0, ...blocks.map((block) => block.executantes.length));
                    const requiredCount = result.requisitos_mao_de_obra?.reduce(
                      (sum, row) => sum + Math.max(0, Number(row.quantidade) || 0), 0,
                    ) || plan?.requisitos[key]?.pessoas || 0;
                    const needsHelper = assignedCount < requiredCount;
                    return <article key={result.numero_ot} className="space-y-3 rounded-lg border border-amber-300/25 bg-amber-300/5 p-3">
                      <div>
                        <h3 className="text-sm font-semibold text-amber-100">Falta de mão de obra · OT {result.numero_ot}</h3>
                        <p className="mt-1 text-xs text-slate-300">{result.erro}</p>
                      </div>
                      <ul className="space-y-1 text-xs text-slate-300">
                        {result.requisitos_mao_de_obra?.map((row, index) => <li key={`${row.especialidade}-${row.orgid}-${index}`}>
                          {row.quantidade} × especialidade {row.especialidade || "não informada"}{row.orgid ? ` · ${row.orgid}` : ""}
                          {row.horas_normais ? ` · ${row.horas_normais} h` : ""}
                        </li>)}
                      </ul>
                      <button type="button" className="pcm-primary-button" disabled={busy || !order || !needsHelper}
                        onClick={() => setLaborHelperModalOt(result.numero_ot)}>
                        <UserPlus size={14} /> Adicionar executante
                      </button>
                      {!needsHelper && <p className="text-xs text-emerald-200">Equipe ampliada; aguardando revalidação da OT.</p>}
                      <button type="button" className="pcm-small-button" disabled={busy || !order}
                        onClick={() => void returnBmaOrderToPortfolio(result)}><Undo2 size={14} /> Voltar à carteira</button>
                    </article>;
                  })}
              </div>}
          </>}
          {bmaMonitor?.mode === "planning_import" && <>
            <dl className="grid grid-cols-2 gap-2 text-center text-xs">
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">Lidas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-white">{bmaMonitor.processadas ?? 0}/{bmaMonitor.queue_total ?? 0}</dd></div>
              <div className="rounded-lg border border-white/10 p-2"><dt className="text-slate-400">No cronograma</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-emerald-200">{bmaMonitor.importadas?.length ?? 0}</dd></div>
            </dl>
            {!!bmaMonitor.resultados?.length && <div className="max-h-[45vh] overflow-auto rounded border border-white/10">
              <table className="min-w-[900px] w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr><th className="p-2">OT</th><th className="p-2">Execução</th><th className="p-2">Início planejado</th><th className="p-2">Fim planejado</th><th className="p-2">Duração</th><th className="p-2">Executantes</th><th className="p-2">Leitura</th></tr>
                </thead>
                <tbody>{bmaMonitor.resultados.map((result) => <tr key={result.numero_ot} className="border-t border-white/10 align-top text-slate-200">
                  <td className="p-2"><span className="font-medium text-white">{result.numero_ot}</span><span className="mt-1 block max-w-56 text-slate-400">{result.descricao || "Sem descrição"}</span></td>
                  <td className="p-2">{result.status?.trim().toUpperCase() === "INPRG" ? "Em execução" : result.status || "Não informado"}</td>
                  <td className="whitespace-nowrap p-2">{result.inicio_planejado || "—"}</td>
                  <td className="whitespace-nowrap p-2">{result.termino_planejado || "—"}</td>
                  <td className="whitespace-nowrap p-2">{result.duracao_planejada ? `${result.duracao_planejada} h` : "—"}</td>
                  <td className="max-w-56 p-2">{result.executor || "Sem executante atribuído"}</td>
                  <td className="p-2">{result.erro || "OK"}</td>
                </tr>)}</tbody>
              </table>
            </div>}
            {!!bmaMonitor.avisos_importacao?.length && <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-amber-400/20 p-2 text-xs text-amber-200">
              {bmaMonitor.avisos_importacao.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>}
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            {bmaMonitor?.mode === "planning_send" && !!bmaMonitor.resultados?.length
              && ["completed", "failed", "stopped"].includes(bmaMonitor.status)
              && <button type="button" className="pcm-small-button" onClick={() => void downloadBmaResults()}><Download size={14} /> Baixar Excel</button>}
            {bmaMonitor?.mode === "planning_import" && bmaMonitor.status === "completed" && !bmaMonitor.import_applied
              && !!bmaMonitor.resultados?.length && <button type="button" className="pcm-primary-button" disabled={busy} onClick={() => void applyBmaScheduleImport()}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : <CalendarDays size={14} />} Colocar no cronograma
              </button>}
            {bmaMonitor?.mode === "planning_send" && bmaMonitor.status === "completed" && (bmaMonitor.pendentes ?? 0) > 0 &&
              <button type="button" className="pcm-primary-button" disabled={busy} onClick={() => void retryPendingBmaOrders()}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />} Revalidar pendências
              </button>}
            {bmaMonitor?.mode === "planning_send" && ["starting", "monitoring"].includes(bmaMonitor.status) &&
              <button type="button" className="pcm-small-button text-amber-200" onClick={() => void stopBmaProgress()}>Interromper</button>}
            {(bmaMonitor?.progress === 100 || bmaMonitor?.status === "failed" || bmaMonitorError || bmaMonitor?.status === "stopped") &&
              <button type="button" className="pcm-small-button" onClick={closeBmaProgress}>Fechar</button>}
          </div>
        </section>
      </div>}
      {laborHelperModalOt && laborHelperModalOrder && <div className="fixed inset-0 z-[110] grid place-items-center overflow-y-auto bg-black/80 p-4"
        onMouseDown={(event) => { if (event.target === event.currentTarget) closeLaborHelperModal(); }}>
        <section id="labor-helper-dialog" role="dialog" aria-modal="true" aria-labelledby="labor-helper-title"
          className="pcm-panel my-auto max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 id="labor-helper-title" className="text-base font-semibold text-white">{preflightPending ? "Completar equipe antes do envio" : "Adicionar executante"} · OT {laborHelperModalOt}</h2>
              <p className="mt-1 text-sm text-slate-300">Selecione alguém disponível nas datas desta atividade. A especialidade não será usada como filtro. O BMA ainda não foi aberto.</p>
            </div>
            <button type="button" className="pcm-small-button" aria-label="Fechar seleção de executante"
              onClick={closeLaborHelperModal}><X size={16} /></button>
          </div>
          <p className="text-xs text-slate-400">Datas da OT: {laborHelperModalDates.map(dayMonth).join(", ") || "não programada"}</p>
          {!!laborHelperModalRequirements.length && <ul className="space-y-1 rounded-lg border border-border p-3 text-xs text-muted-foreground">
            {laborHelperModalRequirements.map((row, index) => <li key={`${row.especialidade}-${row.orgid}-${index}`}>
              {row.quantidade} × {row.especialidade || "especialidade"}{row.horas_normais ? ` · ${row.horas_normais} h` : ""}
            </li>)}
          </ul>}
          {laborHelperModalCandidates.length && laborHelperModalCandidate ? <div className="space-y-3">
            <label className="block text-sm text-slate-200">Executante disponível
              <select className={`${input} mt-1`} value={laborHelperModalSelectedId} onChange={(event) => {
                setLaborHelperSelections((current) => ({ ...current, [laborHelperModalOt]: event.target.value }));
                setLaborOvertimeHours((current) => { const next = { ...current }; delete next[laborHelperModalOt]; return next; });
              }}>
                {laborHelperModalCandidates.map((item) => <option key={item.person.id} value={item.person.id}>
                  {item.person.nome} · {item.person.matricula} · {item.person.funcao_descricao}
                  {item.overtimeMinimum > 0 ? ` · mínimo ${formatNumber(item.overtimeMinimum)} h extra` : " · sem extra semanal"}
                </option>)}
              </select>
            </label>
            <label className="block text-sm text-slate-200">Hora extra semanal autorizada (h)
              <input className={`${input} mt-1`} type="number" min={laborHelperModalCandidate.overtimeMinimum}
                max={laborHelperModalCandidate.hours} step="0.5"
                value={laborHelperModalOvertimeText ?? laborHelperModalCandidate.overtimeMinimum}
                onChange={(event) => setLaborOvertimeHours((current) => ({ ...current, [laborHelperModalOt]: event.target.value }))} />
            </label>
            <p className="text-xs text-slate-400">A equipe e a disponibilidade são conferidas novamente ao salvar. Hora extra só é necessária para cobrir excesso da capacidade semanal.</p>
          </div> : <p className="rounded border border-amber-300/25 bg-amber-300/5 p-3 text-sm text-amber-100">
            Não há executante da equipe livre em todas as datas desta OT, mesmo considerando outras especialidades.
          </p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="pcm-small-button" onClick={closeLaborHelperModal}>Cancelar</button>
            <button type="button" className="pcm-primary-button" disabled={busy || !laborHelperModalCandidate
              || !Number.isFinite(laborHelperModalOvertime)
              || laborHelperModalOvertime < laborHelperModalCandidate.overtimeMinimum
              || laborHelperModalOvertime > laborHelperModalCandidate.hours}
              onClick={() => laborHelperModalResult
                ? void saveBmaLaborHelper(laborHelperModalResult, laborHelperModalSelectedId)
                : void saveLaborHelper(laborHelperModalOrder, laborHelperModalSelectedId, laborHelperModalRequirements)}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <UserPlus size={14} />}
              {preflightPending ? "Adicionar e continuar" : "Adicionar executante"}
            </button>
          </div>
        </section>
      </div>}
    </main>
  </>;
}
