import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FileSpreadsheet,
  ListChecks,
  Search,
  Tag,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { OrdemTrabalho } from "@/services/api";
import { orderKey } from "@/services/pcm";
import { cellText, getWorkType, normalize } from "@/utils/orderFilters";
import { formatNumber, isAlreadyPlannedOrder, isFutureStartOrder, isOverdueForPlanningPeriod, isWaitingForPlanningOrder, isStartWithinPlanningPeriod, localDate, numericField, orderInPeriod } from "@/utils/pcmDashboard";
import { orderPeriodState } from "@/utils/workPlanning";
import { plannedLabor } from "@/utils/plannedLabor";

type Tab = "selected" | "overdue" | "within" | "type-e" | "anticipable" | "all" | "planned";
type Category = { overdue: boolean; within: boolean; typeE: boolean; anticipable: boolean; waiting: boolean; alreadyPlanned: boolean };

type Props = {
  orders: OrdemTrabalho[];
  availableOrderCount: number;
  period: { inicio: string; fim: string } | null;
  periodApplied: boolean;
  selectedOrderKeys: string[];
  onSelectionChange: (keys: string[]) => void;
  availableHours: number | null;
  specialtyPending: number;
  sending: boolean;
  onSendToResources: () => void;
  onExportAllOrders?: () => void;
};

const PAGE_SIZE = 10;

function categoryOf(order: OrdemTrabalho, period: Props["period"]): Category {
  const state = orderPeriodState(order).state;
  const alreadyPlanned = isAlreadyPlannedOrder(order);
  const waiting = isWaitingForPlanningOrder(order);
  const overdue = !!period && isOverdueForPlanningPeriod(order, period.inicio) && !alreadyPlanned;
  const typeE = getWorkType(order) === "E";
  return {
    overdue,
    within: !!period && isStartWithinPlanningPeriod(order, period.inicio, period.fim) && !overdue,
    typeE,
    anticipable: !!period && isFutureStartOrder(order, period.inicio, period.fim) && !alreadyPlanned && !waiting,
    waiting,
    alreadyPlanned,
  };
}

function dateLabel(value: string): string {
  const date = localDate(value);
  return date ? date.split("-").reverse().join("/") : "—";
}

function targetDate(order: OrdemTrabalho): string {
  return cellText(order, "targcompdate") || cellText(order, "targstartdate");
}

function CategoryBadge({ category, activeTab }: { category: Category; activeTab: Tab }) {
  if (category.waiting)
    return <span className="rounded bg-amber-400/10 px-2 py-1 text-[10px] font-semibold text-amber-700">AGUARDANDO PLANEJAMENTO</span>;
  if (activeTab === "planned" && category.alreadyPlanned)
    return <span className="rounded bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">JÁ PLANEJADA</span>;
  if (category.overdue) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded bg-danger/10 px-2 py-1 text-[10px] font-semibold text-danger">ATRASADA</span>
        {category.typeE && <span className="rounded bg-violet-400/10 px-2 py-1 text-[10px] font-semibold text-violet-400">TIPO E</span>}
      </span>
    );
  }
  if (category.typeE) return <span className="rounded bg-violet-400/10 px-2 py-1 text-[10px] font-semibold text-violet-400">TIPO E</span>;
  if (category.anticipable) return <span className="rounded bg-info/10 px-2 py-1 text-[10px] font-semibold text-info">ANTECIPÁVEL</span>;
  if (category.within) return <span className="rounded bg-success/10 px-2 py-1 text-[10px] font-semibold text-success">NO PERÍODO</span>;
  return <span className="rounded bg-muted px-2 py-1 text-[10px] font-semibold text-muted-foreground">DISPONÍVEL</span>;
}

export default function PcmOrderSelection({
  orders,
  availableOrderCount,
  period,
  periodApplied,
  selectedOrderKeys,
  onSelectionChange,
  availableHours,
  specialtyPending,
  sending,
  onSendToResources,
  onExportAllOrders,
}: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState<"target" | "wonum" | "status">("target");
  const [page, setPage] = useState(0);
  const [detailsOrder, setDetailsOrder] = useState<OrdemTrabalho | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(selectedOrderKeys), [selectedOrderKeys]);
  const categories = useMemo(() => new Map(orders.map((order) => [orderKey(order), categoryOf(order, period)])), [orders, period]);
  const eligibleKeys = useMemo(() => new Set(orders.filter((order) => {
    const category = categories.get(orderKey(order));
    return !!category && (category.overdue || category.within || category.typeE || category.anticipable || category.waiting || category.alreadyPlanned);
  }).map(orderKey)), [orders, categories]);
  useEffect(() => {
    if (!periodApplied) return;
    const eligibleSelection = [...new Set(selectedOrderKeys.filter((key) => eligibleKeys.has(key)))];
    if (eligibleSelection.length !== selectedOrderKeys.length
      || eligibleSelection.some((key, index) => key !== selectedOrderKeys[index])) onSelectionChange(eligibleSelection);
  }, [periodApplied, eligibleKeys, selectedOrderKeys, onSelectionChange]);
  const counts = useMemo(() => orders.reduce((result, order) => {
    const category = categories.get(orderKey(order));
    if (!category) return result;
    if (category.overdue) result.overdue += 1;
    if (category.within) result.within += 1;
    if (category.typeE) result.typeE += 1;
    if (category.anticipable) result.anticipable += 1;
    if (category.waiting) result.waiting += 1;
    if (category.alreadyPlanned) result.alreadyPlanned += 1;
    return result;
  }, { overdue: 0, within: 0, typeE: 0, anticipable: 0, waiting: 0, alreadyPlanned: 0 }), [orders, categories]);

  const statuses = useMemo(() => [...new Set(orders.map((order) => order.status.trim().toUpperCase()).filter(Boolean))].sort(), [orders]);
  const filteredOrders = useMemo(() => {
    const query = normalize(search.trim());
    const rows = orders.filter((order) => {
      const key = orderKey(order);
      const category = categories.get(key);
      if (!category) return false;
      if (activeTab === "selected" && !selectedSet.has(key)) return false;
      if (activeTab === "overdue" && !category.overdue) return false;
      if (activeTab === "within" && !category.within) return false;
      if (activeTab === "type-e" && !category.typeE) return false;
      if (activeTab === "anticipable" && !category.anticipable) return false;
      if (activeTab === "all" && orders.length === 0) return false;
      if (activeTab === "planned" && !category.alreadyPlanned) return false;
      if (statusFilter && order.status.toUpperCase() !== statusFilter) return false;
      return !query || normalize(`${order.wonum} ${cellText(order, "description")}`).includes(query);
    });
    return [...rows].sort((left, right) => {
      if (sortBy === "wonum") return left.wonum.localeCompare(right.wonum, "pt-BR", { numeric: true });
      if (sortBy === "status") return left.status.localeCompare(right.status, "pt-BR");
      return targetDate(left).localeCompare(targetDate(right)) || left.wonum.localeCompare(right.wonum, "pt-BR", { numeric: true });
    });
  }, [orders, categories, activeTab, selectedSet, statusFilter, search, sortBy]);

  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleOrders = filteredOrders.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
  const filteredKeys = filteredOrders.map(orderKey);
  const selectedFilteredCount = filteredKeys.filter((key) => selectedSet.has(key)).length;
  const allFilteredSelected = filteredKeys.length > 0 && selectedFilteredCount === filteredKeys.length;
  const someFilteredSelected = selectedFilteredCount > 0 && !allFilteredSelected;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someFilteredSelected;
  }, [someFilteredSelected]);
  const selectedOrders = orders.filter((order) => selectedSet.has(orderKey(order)));
  const selectedHours = selectedOrders.reduce((sum, order) => sum + (numericField(order, "estlabhrs") ?? 0), 0);
  const selectedMissingHours = selectedOrders.filter((order) => numericField(order, "estlabhrs") === null).length;
  const selectedRestricted = selectedOrders.filter((order) => cellText(order, "sneconstraint") || cellText(order, "fnlconstraint")).length;
  const selectedCategories = selectedOrders.reduce((result, order) => {
    const category = categories.get(orderKey(order));
    if (!category) return result;
    if (category.overdue) result.overdue += 1;
    if (category.within) result.within += 1;
    if (category.typeE) result.typeE += 1;
    if (category.anticipable) result.anticipable += 1;
    if (category.waiting) result.waiting += 1;
    if (category.alreadyPlanned) result.alreadyPlanned += 1;
    return result;
  }, { overdue: 0, within: 0, typeE: 0, anticipable: 0, waiting: 0, alreadyPlanned: 0 });
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "selected", label: "Selecionadas", count: selectedOrderKeys.length },
    { id: "overdue", label: "Atrasadas", count: counts.overdue },
    { id: "within", label: "Dentro do prazo", count: counts.within },
    { id: "type-e", label: "Tipo E", count: counts.typeE },
    { id: "anticipable", label: "Antecipáveis", count: counts.anticipable },
    { id: "all", label: "Todas", count: orders.length },
    { id: "planned", label: "Já planejadas", count: counts.alreadyPlanned },
  ];
  const detailsLabor = detailsOrder ? plannedLabor(detailsOrder) : [];
  const detailsDuration = detailsOrder ? numericField(detailsOrder, "estdur") : null;
  const detailsLaborHours = detailsOrder ? numericField(detailsOrder, "estlabhrs") : null;
  const detailsLongDescription = detailsOrder ? cellText(detailsOrder, "description_longdescription").trim() : "";

  function setTab(tab: Tab) {
    setActiveTab(tab);
    setPage(0);
  }

  function toggleOrder(key: string) {
    onSelectionChange(selectedSet.has(key)
      ? selectedOrderKeys.filter((item) => item !== key)
      : [...selectedOrderKeys, key]);
  }

  function toggleFiltered() {
    onSelectionChange(allFilteredSelected
      ? selectedOrderKeys.filter((key) => !filteredKeys.includes(key))
      : [...new Set([...selectedOrderKeys, ...filteredKeys])]);
  }

  function clearFilters() {
    setActiveTab("all");
    setSearch("");
    setStatusFilter("");
    setSortBy("target");
    setPage(0);
  }

  return (
    <div className="grid min-w-0 items-start gap-3 p-[14px] xl:grid-cols-[minmax(0,1fr)_280px]">
      <fieldset disabled={!periodApplied} aria-label="Painel de seleção de ordens" className="min-w-0 border-0 p-0 disabled:opacity-60">
      <div className="min-w-0 space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <article className="rounded-md border border-danger/20 bg-danger/5 p-3">
            <div className="flex items-center gap-2 text-danger"><Clock3 size={16} /><strong className="text-lg tabular-nums">{formatNumber(counts.overdue)}</strong></div>
            <h2 className="mt-1 text-xs font-semibold text-foreground">Atrasadas</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">Prazo final vencido</p>
          </article>
          <article className="rounded-md border border-success/20 bg-success/5 p-3">
            <div className="flex items-center gap-2 text-success"><CalendarDays size={16} /><strong className="text-lg tabular-nums">{formatNumber(counts.within)}</strong></div>
            <h2 className="mt-1 text-xs font-semibold text-foreground">Dentro do período</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">Janela compatível com as datas</p>
          </article>
          <article className="rounded-md border border-violet-400/20 bg-violet-400/5 p-3">
            <div className="flex items-center gap-2 text-violet-400"><Tag size={16} /><strong className="text-lg tabular-nums">{formatNumber(counts.typeE)}</strong></div>
            <h2 className="mt-1 text-xs font-semibold text-foreground">Tipo E</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">Corretivas elegíveis</p>
          </article>
          <article className="rounded-md border border-info/20 bg-info/5 p-3">
            <div className="flex items-center gap-2 text-info"><ArrowDownWideNarrow size={16} /><strong className="text-lg tabular-nums">{formatNumber(counts.anticipable)}</strong></div>
            <h2 className="mt-1 text-xs font-semibold text-foreground">Antecipáveis</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">Início permitido mais adiante</p>
          </article>
          <article className="rounded-md border border-border bg-muted/40 p-3">
            <div className="flex items-center gap-2 text-primary"><ListChecks size={16} /><strong className="text-lg tabular-nums">{formatNumber(availableOrderCount)}</strong></div>
            <h2 className="mt-1 text-xs font-semibold text-foreground">Disponíveis</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">OTs elegíveis neste período</p>
          </article>
        </div>

        <section className="overflow-hidden rounded-md border border-border bg-surface-elevated" aria-label="Ordens disponíveis para seleção">
          <div className="flex items-center justify-between gap-2 border-b border-border">
            <div className="flex min-w-0 flex-1 overflow-x-auto" role="tablist" aria-label="Categorias de OTs">
              {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id}
                onClick={() => setTab(tab.id)}
                className={`inline-flex min-h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition ${activeTab === tab.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                {tab.label}<span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{formatNumber(tab.count)}</span>
              </button>)}
            </div>
            <button type="button" disabled={!periodApplied || !orders.length || sending} onClick={onExportAllOrders}
              aria-label="Baixar todas as OTs em Excel" title="Baixar todas as OTs em Excel"
              className="grid size-9 shrink-0 place-items-center rounded text-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-40">
              <FileSpreadsheet size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="grid gap-2 border-b border-border p-3 lg:grid-cols-[minmax(220px,1fr)_140px_150px_auto]">
            <label className="relative min-w-0">
              <span className="sr-only">Buscar por número da OT ou título</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }}
                placeholder="Buscar por número da OT ou título..."
                className="h-9 w-full rounded border border-border bg-surface px-3 pl-9 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
            </label>
            <label className="sr-only" htmlFor="pcm-selection-status">Status</label>
            <select id="pcm-selection-status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(0); }}
              className="h-9 min-w-0 rounded border border-border bg-surface px-2 text-xs text-foreground">
              <option value="">Status: Todos</option>{statuses.map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
            <label className="sr-only" htmlFor="pcm-selection-sort">Ordenar por</label>
            <select id="pcm-selection-sort" value={sortBy} onChange={(event) => { setSortBy(event.target.value as typeof sortBy); setPage(0); }}
              className="h-9 min-w-0 rounded border border-border bg-surface px-2 text-xs text-foreground">
              <option value="target">Ordenar: Data-alvo</option><option value="wonum">Ordenar: OT</option><option value="status">Ordenar: Status</option>
            </select>
            <button type="button" onClick={clearFilters} className="inline-flex h-9 items-center justify-center gap-1.5 rounded border border-border px-3 text-xs font-medium text-primary hover:bg-primary/5">
              <Trash2 size={13} aria-hidden="true" /> Limpar filtros
            </button>
          </div>

          <div className="max-h-[min(64vh,620px)] min-h-[260px] overflow-auto">
            <table className="w-full min-w-[900px] border-collapse text-left text-xs">
              <caption className="sr-only">Ordens de trabalho disponíveis no período confirmado</caption>
              <thead className="sticky top-0 z-10 bg-muted/80 text-[11px] text-foreground backdrop-blur">
                <tr>
                  <th scope="col" className="w-9 border-b border-border px-2 py-2"><input ref={selectAllRef} type="checkbox" aria-label="Selecionar todas as OTs filtradas em todas as páginas"
                    aria-checked={someFilteredSelected ? "mixed" : allFilteredSelected}
                    checked={allFilteredSelected} onChange={toggleFiltered} disabled={!filteredKeys.length || sending} className="size-4 accent-primary" /></th>
                  <th scope="col" className="w-[118px] border-b border-border px-2 py-2">Categoria</th>
                  <th scope="col" className="w-[105px] border-b border-border px-2 py-2">OT</th>
                  <th scope="col" className="min-w-[220px] border-b border-border px-2 py-2">Título</th>
                  <th scope="col" className="w-[100px] border-b border-border px-2 py-2">Status</th>
                  <th scope="col" className="w-[130px] border-b border-border px-2 py-2">Não iniciar antes de</th>
                  <th scope="col" className="w-[140px] border-b border-border px-2 py-2">Não terminar depois de</th>
                  <th scope="col" className="w-[100px] border-b border-border px-2 py-2">Data-alvo</th>
                  <th scope="col" className="w-10 border-b border-border px-2 py-2"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((order) => {
                  const key = orderKey(order);
                  const category = categories.get(key) ?? { overdue: false, within: false, typeE: false, anticipable: false, waiting: false, alreadyPlanned: false };
                  return <tr key={key} className="border-b border-border/70 hover:bg-primary/[0.025]">
                    <td className="px-2 py-1"><input type="checkbox" aria-label={`Selecionar OT ${order.wonum}`} checked={selectedSet.has(key)}
                      onChange={() => toggleOrder(key)} disabled={sending} className="size-4 accent-primary" /></td>
                    <td className="px-2 py-1"><CategoryBadge category={category} activeTab={activeTab} /></td>
                    <th scope="row" className="whitespace-nowrap px-2 py-1 font-semibold tabular-nums text-foreground">{order.wonum}</th>
                    <td className="max-w-[360px] px-2 py-1 text-[11px] leading-4 text-foreground"><span className="line-clamp-2">{cellText(order, "description") || "Sem descrição"}</span></td>
                    <td className="px-2 py-1"><span className="rounded bg-muted px-2 py-1 text-[10px] font-medium text-muted-foreground">{order.status || "—"}</span></td>
                    <td className="whitespace-nowrap px-2 py-1 tabular-nums text-muted-foreground">{dateLabel(cellText(order, "sneconstraint"))}</td>
                    <td className="whitespace-nowrap px-2 py-1 tabular-nums text-muted-foreground">{dateLabel(cellText(order, "fnlconstraint"))}</td>
                    <td className={`whitespace-nowrap px-2 py-1 tabular-nums ${category.overdue ? "font-semibold text-danger" : "text-muted-foreground"}`}>{dateLabel(targetDate(order))}</td>
                    <td className="px-2 py-1"><button type="button" aria-label={`Ver detalhes da OT ${order.wonum}`} title={`Ver ${cellText(order, "description") || order.wonum}`}
                      onClick={() => setDetailsOrder(order)} className="grid size-7 place-items-center rounded text-primary hover:bg-primary/10"><Eye size={15} aria-hidden="true" /></button></td>
                  </tr>;
                })}
                {!visibleOrders.length && <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma OT encontrada com esses filtros.</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px] text-muted-foreground">
            <span>Mostrando {filteredOrders.length ? currentPage * PAGE_SIZE + 1 : 0}–{Math.min((currentPage + 1) * PAGE_SIZE, filteredOrders.length)} de {filteredOrders.length} OTs</span>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Página anterior" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button>
              <span>Página {currentPage + 1} de {pageCount}</span>
              <button type="button" aria-label="Próxima página" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)} className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button>
            </div>
          </footer>
        </section>
      </div>
      </fieldset>

      <aside className="sticky top-[80px] grid gap-3" aria-label="Resumo da seleção">
        <section className="rounded-md border border-border bg-surface-elevated p-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><CheckCircle2 size={17} className="text-success" /> Resumo da seleção</h2>
          <div className="mt-3 flex items-end gap-2 border-b border-border pb-3">
            <strong className="text-3xl font-bold leading-none tabular-nums text-primary">{formatNumber(selectedOrderKeys.length)}</strong>
            <span className="pb-0.5 text-xs font-semibold text-foreground">OTs selecionadas</span>
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">de {formatNumber(availableOrderCount)} disponíveis</p>
          <ul className="mt-3 grid gap-2 text-xs">
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-danger" />Atrasadas</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.overdue)}</strong></li>
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-success" />Dentro do período</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.within)}</strong></li>
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-violet-400" />Tipo E</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.typeE)}</strong></li>
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-info" />Antecipáveis</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.anticipable)}</strong></li>
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-amber-400" />Aguardando planejamento</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.waiting)}</strong></li>
            <li className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-2 text-muted-foreground"><i className="size-2 rounded-full bg-primary" />Já planejadas</span><strong className="tabular-nums text-foreground">{formatNumber(selectedCategories.alreadyPlanned)}</strong></li>
          </ul>
          <div className="mt-3 grid gap-2 border-t border-border pt-3 text-[11px]">
            <div className="flex items-center justify-between gap-2 text-muted-foreground"><span className="inline-flex items-center gap-1.5"><Clock3 size={13} />HH selecionado</span><strong className="text-foreground">{selectedMissingHours ? `${formatNumber(selectedHours)} h · parcial` : `${formatNumber(selectedHours)} h`}</strong></div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground"><span>HH disponível</span><strong className="text-foreground">{availableHours === null ? "—" : `${formatNumber(availableHours)} h`}</strong></div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground"><span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} />Com restrição</span><strong className="text-warning">{formatNumber(selectedRestricted)}</strong></div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground"><span className="inline-flex items-center gap-1.5"><Wrench size={13} />Especialidade pendente</span><strong className={specialtyPending ? "text-warning" : "text-success"}>{formatNumber(specialtyPending)}</strong></div>
          </div>
          <button type="button" disabled={!selectedOrderKeys.length || sending} onClick={() => onSelectionChange([])}
            className="mt-2 inline-flex min-h-9 w-full items-center justify-center gap-2 rounded border border-border text-xs font-semibold text-muted-foreground hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50">
            <Trash2 size={14} /> Limpar seleção
          </button>
          <button type="button" disabled={!selectedOrderKeys.length || !periodApplied || sending} onClick={onSendToResources}
            className="mt-2 inline-flex min-h-[58px] w-full items-center justify-center gap-2 rounded-md bg-success px-3 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-success/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-success disabled:cursor-not-allowed disabled:opacity-50">
            {sending ? <Clock3 size={17} className="animate-pulse" /> : <ChevronRight size={18} />}
            {sending ? "Preparando OTs..." : `Enviar ${formatNumber(selectedOrderKeys.length)} OTs para Recursos`}
          </button>
          {!periodApplied && <p className="mt-2 text-[10px] text-warning">Aplique o período antes de enviar as OTs.</p>}
        </section>
        <section className="rounded-md border border-info/15 bg-info/5 p-3 text-[11px] leading-4 text-muted-foreground">
          <h2 className="mb-1 flex items-center gap-1.5 font-semibold text-foreground"><CalendarDays size={14} className="text-info" /> Dica</h2>
          Selecione primeiro as OTs atrasadas e depois complete a carga com as ordens do período e antecipáveis.
        </section>
      </aside>

      {detailsOrder && <div className="fixed inset-0 z-[120] grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="pcm-order-details-title" onClick={(event) => { if (event.target === event.currentTarget) setDetailsOrder(null); }}>
        <section className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-surface-elevated p-4 shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="text-[10px] font-semibold uppercase text-muted-foreground">Detalhes da ordem</p><h2 id="pcm-order-details-title" className="mt-1 text-base font-semibold text-foreground">{detailsOrder.wonum}</h2><p className="mt-1 text-sm text-foreground">{cellText(detailsOrder, "description") || "Sem descrição"}</p></div>
            <button type="button" aria-label="Fechar detalhes" onClick={() => setDetailsOrder(null)} className="rounded p-1 text-muted-foreground hover:bg-muted"><X size={16} aria-hidden="true" /></button>
          </div>
          <div className="mt-3 border-t border-border pt-3">
            <h3 className="text-[10px] font-semibold uppercase text-muted-foreground">Descrição longa</h3>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-foreground">{detailsLongDescription || "Não informada pelo BMA"}</p>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs">
            <div><dt className="text-muted-foreground">Status da OT</dt><dd className="mt-1 font-medium text-foreground">{detailsOrder.status || "—"}{cellText(detailsOrder, "status_description") && ` · ${cellText(detailsOrder, "status_description")}`}</dd></div>
            <div><dt className="text-muted-foreground">Tipo da OT</dt><dd className="mt-1 font-medium text-foreground">{getWorkType(detailsOrder) || "—"}</dd></div>
            <div><dt className="text-muted-foreground">Duração estimada</dt><dd className="mt-1 font-medium text-foreground">{detailsDuration === null ? "—" : `${formatNumber(detailsDuration)} h`}</dd></div>
            <div><dt className="text-muted-foreground">HH estimado</dt><dd className="mt-1 font-medium text-foreground">{detailsLaborHours === null ? "—" : `${formatNumber(detailsLaborHours)} h`}</dd></div>
            <div><dt className="text-muted-foreground">Setor</dt><dd className="mt-1 font-medium text-foreground">{detailsOrder.maintenanceshop || "—"}</dd></div>
            <div><dt className="text-muted-foreground">Local</dt><dd className="mt-1 font-medium text-foreground">{cellText(detailsOrder, "location") || "—"}</dd></div>
            <div><dt className="text-muted-foreground">Não iniciar antes de</dt><dd className="mt-1 font-medium text-foreground">{dateLabel(cellText(detailsOrder, "sneconstraint"))}</dd></div>
            <div><dt className="text-muted-foreground">Não terminar depois de</dt><dd className="mt-1 font-medium text-foreground">{dateLabel(cellText(detailsOrder, "fnlconstraint"))}</dd></div>
            <div className="col-span-2"><dt className="text-muted-foreground">Tipo de mão de obra</dt>
              {detailsLabor.length ? <ul className="mt-1 grid gap-1.5">{detailsLabor.map((row, index) => <li key={`${row.craft}-${row.orgid}-${index}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded bg-muted/50 px-2 py-1.5 text-foreground">
                <span className="font-medium">{row.craft}</span><span className="text-muted-foreground">{row.quantity ? `${row.quantity} executante(s)` : "Quantidade não informada"}{row.hours ? ` · ${row.hours} h` : ""}</span>
              </li>)}</ul> : <dd className="mt-1 font-medium text-foreground">Não informada pelo BMA</dd>}
            </div>
          </dl>
          <button type="button" onClick={() => setDetailsOrder(null)} className="mt-4 min-h-9 w-full rounded border border-border text-xs font-semibold text-primary hover:bg-primary/5">Fechar</button>
        </section>
      </div>}
    </div>
  );
}