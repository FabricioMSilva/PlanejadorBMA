import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle, BarChart3, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, Download, Droplets, Eye, FlaskConical, Gauge, Layers3,
  LockKeyhole, MoreVertical, Pencil, Plus, Plug, Recycle, RefreshCw, ScanSearch, Search, Settings2, Snowflake, Square, Table2, Trash2, UsersRound, Wrench, X, Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CalendarioTurnos, EquipeSalva, PlanejamentoEquipe } from "@/services/api";
import type { BmaPageMonitor } from "@/services/pcm";
import type { PcmData, specialtyResourceSummary } from "@/utils/pcmDashboard";
import { filterSpecialtyResources, formatNumber, portfolio, specialtyResourceStatus } from "@/utils/pcmDashboard";
import PlanningDateInput from "@/components/PlanningDateInput";
import { Tooltip } from "@/components/ui/Tooltip";
import ParetoChart from "@/components/ParetoChart";
import { cellText } from "@/utils/orderFilters";
import { periodoValido } from "@/utils/laborPlanning";
import { plannedLabor } from "@/utils/plannedLabor";

export type IndicatorExport = "periodo" | "backlog" | "corretivas" | "especialidades";
const SPECIALTY_ICONS: Record<string, LucideIcon> = { "300": Wrench, "240": Zap, "740": Gauge, "800": FlaskConical,
  "180": Settings2, "170": Wrench, "860": UsersRound, "450": Snowflake, "210": Plug, "730": Recycle, "700": Droplets };
const SPECIALTY_STATUS = { available: "Disponível", deficit: "Déficit", partial: "Parcial", unconfirmed: "Não confirmada" };

type Props = {
  data: PcmData; canPlan: boolean; teamLoading: boolean; loading: boolean; dataError: string; periodApplied: boolean;
  specialtyResources: ReturnType<typeof specialtyResourceSummary>;
  preparationPending: number;
  onExportOrders: (kind: IndicatorExport, specialtyCodes?: string[]) => Promise<void>;
};
type PreparationCollectionProps = {
  preparationQueueCount: number;
  databaseOrderCount: number;
  lastOrdersUpdated: string | null;
  onProceedToAllocation: () => void;
  collectionMonitor: BmaPageMonitor | null;
  collectionStarting: boolean;
  collectionError: string;
  onCollectPreparation: () => void;
  onCancelPreparation: () => void;
};
const inputClass = "h-10 w-full min-w-0 rounded border border-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-40";

type PlanningControlsProps = {
  view?: "selection" | "resources";
  sectors?: string[];
  inicio: string; fim: string; calendario: CalendarioTurnos | null;
  setInicio: (value: string) => void; setFim: (value: string) => void;
  canPlan: boolean; canDefineTeam: boolean; teamLoading: boolean; teamError: string;
  savedTeam: PlanejamentoEquipe | null; onTeam: () => void;
  savedTeamName: string; onClearSavedTeam: () => void;
  savedTeams: EquipeSalva[]; savedTeamsError: string; applyingSavedTeam: boolean;
  onApplySavedTeam: (team: EquipeSalva) => Promise<boolean>;
  onEditSavedTeam: (team: EquipeSalva) => void; onDeleteSavedTeam: (team: EquipeSalva) => void;
  deletingSavedTeamName: string;
  periodApplied: boolean; periodUpdating: boolean; orderCount: number;
} & PreparationCollectionProps;

export function PcmPlanningControls(props: PlanningControlsProps) {
  const reducedMotion = useReducedMotion();
  const savedTeamsMenu = useRef<HTMLDetailsElement>(null);
  const view = props.view ?? "selection";
  const teams = [...new Set((props.savedTeam?.executantes ?? [])
    .filter((member) => member.jornada === "equipe" && member.equipe)
    .map((member) => member.equipe as number))];
  const savedTeamsDisabled = !props.periodApplied || props.teamLoading || props.applyingSavedTeam;
  const collectionMonitor = props.collectionMonitor;
  const collectionActive = !!collectionMonitor && ["starting", "monitoring", "stopping"].includes(collectionMonitor.status);
  const collectionProgress = collectionMonitor?.progress ?? 0;
  const working = props.collectionStarting || collectionActive;
  const duration = props.inicio && props.fim && periodoValido(props.inicio, props.fim)
    ? Math.round((Date.parse(`${props.fim}T00:00:00Z`) - Date.parse(`${props.inicio}T00:00:00Z`)) / 86400000) + 1
    : null;
  const completeOrders = Math.max(0, props.orderCount - props.preparationQueueCount);
  const lastOrdersUpdated = props.lastOrdersUpdated
    ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(props.lastOrdersUpdated))
    : "não disponível";
  return (
    <motion.section initial={reducedMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
      className="w-full min-w-0 rounded-md border border-border bg-surface-elevated p-[14px]" aria-label={view === "resources" ? "Escolha da equipe" : "Período do planejamento"}>
      <div className="grid min-w-0 gap-3">
        <fieldset disabled={working || props.applyingSavedTeam || props.periodUpdating} className={`min-w-0 ${view === "resources" ? "hidden" : ""}`}>
          <legend className="flex items-center gap-2 text-xs font-bold uppercase text-foreground"><CalendarDays size={17} className="text-primary" /> Período do planejamento</legend>
          <div className="mt-2 grid grid-cols-2 items-end gap-3 md:grid-cols-[minmax(150px,1fr)_minmax(150px,1fr)_minmax(120px,1fr)_100px_auto]">
            <label className="min-w-0 text-[11px] font-medium text-muted-foreground">Início planejado
              <PlanningDateInput aria-label="Início do planejamento" value={props.inicio} calendario={props.calendario} equipes={teams} disabled={props.teamLoading || !!props.teamError} onChange={props.setInicio} className={`${inputClass} mt-1`} />
            </label>
            <label className="min-w-0 text-[11px] font-medium text-muted-foreground">Fim planejado
              <PlanningDateInput aria-label="Fim do planejamento" value={props.fim} min={props.inicio || undefined} calendario={props.calendario} equipes={teams} disabled={props.teamLoading || !!props.teamError} onChange={props.setFim} className={`${inputClass} mt-1`} />
            </label>
            <div className="min-w-0 rounded border border-border bg-background px-3 py-1.5">
              <span className="block text-[10px] text-muted-foreground">Setor</span>
              <strong className="block truncate text-xs text-foreground" title={(props.sectors ?? []).join(", ")}>{(props.sectors ?? []).join(", ") || "—"}</strong>
            </div>
            <div className="rounded border border-border bg-background px-3 py-1.5">
              <span className="block text-[10px] text-muted-foreground">Duração</span>
              <strong className="block text-xs text-foreground">{duration === null ? "—" : `${formatNumber(duration)} dias`}</strong>
            </div>
          </div>
        </fieldset>
        <fieldset disabled={!props.periodApplied || working || props.collectionStarting} className={`min-w-0 border-t border-border pt-3 ${view === "selection" ? "hidden" : ""}`}>
          <legend className="flex items-center gap-2 text-sm font-semibold text-foreground"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">02</span><UsersRound size={17} className="text-primary" /> Escolha da Equipe</legend>
          <p className="mb-3 mt-4 text-xs text-muted-foreground">{!props.periodApplied ? "Confirme a data de planejamento para liberar a equipe." : props.canPlan ? `${props.savedTeam?.executantes.length} executante(s) salvos para o período.` : "Selecione a equipe de trabalho."}</p>
          <div className="mb-3 min-w-0">
            <details ref={savedTeamsMenu} className="group relative min-w-0">
              <summary aria-label="Selecionar equipe salva" aria-disabled={savedTeamsDisabled || !props.savedTeams.length}
                onClick={(event) => { if (savedTeamsDisabled || !props.savedTeams.length) event.preventDefault(); }}
                className={`flex min-h-10 list-none items-center justify-between gap-2 rounded border border-border bg-surface px-3 py-2 text-xs text-foreground ${savedTeamsDisabled || !props.savedTeams.length ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
                <span className="truncate">{props.savedTeamName || (props.savedTeamsError ? "Falha ao carregar equipes" : "Selecionar equipe")}</span>
                <ChevronDown size={15} className="shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div role="list" aria-label="Equipes salvas" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded border border-border bg-surface-elevated p-1 shadow-card">
                {props.savedTeamName && <button type="button" onClick={() => {
                  props.onClearSavedTeam();
                  savedTeamsMenu.current?.removeAttribute("open");
                }} className="min-h-9 w-full rounded px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Limpar equipe selecionada</button>}
                {props.savedTeams.length ? props.savedTeams.map((team) => <div key={team.nome} role="listitem" className="flex items-center gap-1 rounded hover:bg-muted/70">
                  <button type="button" disabled={savedTeamsDisabled} onClick={() => {
                    savedTeamsMenu.current?.removeAttribute("open");
                    void props.onApplySavedTeam(team);
                  }} className="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 px-2 text-left text-xs text-foreground disabled:opacity-50">
                    <span className="truncate">{team.nome}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{team.planejamento.executantes.length} executantes</span>
                  </button>
                  <button type="button" aria-label={`Editar equipe ${team.nome}`} title={`Editar equipe ${team.nome}`} disabled={savedTeamsDisabled || props.deletingSavedTeamName === team.nome}
                    onClick={() => { savedTeamsMenu.current?.removeAttribute("open"); props.onEditSavedTeam(team); }}
                    className="grid size-8 shrink-0 place-items-center rounded text-muted-foreground hover:bg-primary/10 hover:text-primary disabled:opacity-40"><Pencil size={14} /></button>
                  <button type="button" aria-label={`Excluir equipe ${team.nome}`} title={`Excluir equipe ${team.nome}`} disabled={savedTeamsDisabled || props.deletingSavedTeamName === team.nome}
                    onClick={() => { savedTeamsMenu.current?.removeAttribute("open"); props.onDeleteSavedTeam(team); }}
                    className="grid size-8 shrink-0 place-items-center rounded text-muted-foreground hover:bg-danger/10 hover:text-danger disabled:opacity-40">
                    {props.deletingSavedTeamName === team.nome ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  </button>
                </div>) : <p className="px-2 py-3 text-xs text-slate-400">Nenhuma equipe salva para este setor.</p>}
              </div>
            </details>
          </div>
          {props.savedTeamsError && <p role="alert" className="mb-2 text-xs text-rose-300">{props.savedTeamsError}</p>}
          <button type="button" disabled={!props.canDefineTeam || props.applyingSavedTeam}
            onClick={props.onTeam} className="pcm-small-button min-h-11 w-full">
            <Plus size={16} /> Criar equipe de trabalho <UsersRound size={16} />
          </button>
          {props.applyingSavedTeam && <p role="status" className="mt-2 flex items-center gap-2 text-xs text-primary"><RefreshCw size={13} className="animate-spin" /> Calculando capacidade...</p>}
          {view === "resources" && <>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 text-[11px]">
              <div><span className="block text-muted-foreground">Período</span><strong className="text-foreground">{props.inicio.split("-").reverse().join("/")} a {props.fim.split("-").reverse().join("/")}</strong></div>
              <div><span className="block text-muted-foreground">Equipe atual</span><strong className="text-foreground">{props.savedTeam?.executantes.length ?? 0} executantes</strong></div>
            </div>
            <button type="button" disabled={!props.canPlan || props.teamLoading || props.applyingSavedTeam}
              onClick={props.onProceedToAllocation} className="pcm-primary-button mt-3 min-h-11 w-full justify-center">
              <CheckCircle2 size={15} /> Prosseguir para distribuição
            </button>
          </>}
        </fieldset>
        <div className="hidden min-w-0 border-t border-border pt-5 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
          <h2 className="hidden flex items-center gap-2 text-sm font-semibold text-foreground"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">03</span><ScanSearch size={17} className="text-primary" /> Coleta de Especialidades</h2>
          <div className="mb-3 mt-3 grid grid-cols-2 gap-2 text-[10px] sm:grid-cols-3">
            <div className="rounded border border-border bg-background px-2 py-1.5"><span className="block text-muted-foreground">OTs no período</span><strong className="text-foreground">{formatNumber(props.orderCount)}</strong></div>
            <div className="rounded border border-border bg-background px-2 py-1.5"><span className="block text-muted-foreground">Faltam especialidades</span><strong className={props.preparationQueueCount ? "text-warning" : "text-success"}>{formatNumber(props.preparationQueueCount)}</strong></div>
            <div className="rounded border border-border bg-background px-2 py-1.5"><span className="block text-muted-foreground">Informações completas</span><strong className="text-foreground">{formatNumber(completeOrders)}</strong></div>
          </div>
          <p className="mb-3 text-[10px] leading-4 text-muted-foreground">Banco do(s) setor(es): {formatNumber(props.databaseOrderCount)} OTs · Última atualização: {lastOrdersUpdated}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={props.teamLoading || !props.canPlan || !props.periodApplied || props.applyingSavedTeam || props.collectionStarting || collectionActive}
              onClick={() => props.preparationQueueCount ? props.onCollectPreparation() : props.onProceedToAllocation()} className="pcm-primary-button min-h-11">
              {working ? <RefreshCw size={15} className="animate-spin" /> : props.preparationQueueCount ? <ScanSearch size={15} /> : <CheckCircle2 size={15} />}
              {working ? "Coletando especialidades..." : props.preparationQueueCount ? "Coletar Especialidades" : "Prosseguir"}
            </button>
            {collectionActive && <button type="button" onClick={props.onCancelPreparation} className="pcm-small-button"><Square size={14} /> Cancelar</button>}
          </div>
          {collectionMonitor && <div className="mt-4 border-t border-border pt-3" role="status">
            <p className="text-xs leading-5 text-foreground">{collectionMonitor.message}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Progresso da coleta da Preparação" aria-valuenow={collectionProgress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${collectionProgress}%` }} />
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">{collectionMonitor.collected_count ?? 0} lida(s) · {collectionMonitor.rows_found ?? 0} com linhas · {collectionMonitor.empty_count ?? 0} vazia(s) · {collectionMonitor.failed_count ?? 0} falha(s) · {collectionProgress}%</p>
            {!!collectionMonitor.failed_wonums?.length && <details className="mt-2 text-xs text-amber-600">
              <summary className="cursor-pointer">Ver falhas da coleta</summary>
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto break-words">{collectionMonitor.failed_wonums.map(failure => <li key={failure.wonum}>{failure.wonum}: {failure.message}</li>)}</ul>
            </details>}
          </div>}
          {props.collectionError && <p role="alert" className="mt-3 text-xs text-rose-500">{props.collectionError}</p>}
        </div>
      </div>
    </motion.section>
  );
}

export default function PcmCommandCenter(props: Props) {
  const { data, canPlan, loading } = props;
  const reducedMotion = useReducedMotion();
  const totalKnown = !loading && !props.dataError;
  const [exporting, setExporting] = useState<IndicatorExport | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [lastExport, setLastExport] = useState<IndicatorExport | null>(null);
  const [specialtySearch, setSpecialtySearch] = useState("");
  const [specialtyFilter, setSpecialtyFilter] = useState<"all" | ReturnType<typeof specialtyResourceStatus>>("all");
  const [specialtyView, setSpecialtyView] = useState<"table" | "chart">("table");
  const [specialtySort, setSpecialtySort] = useState<"requiredHours" | "availableHours" | "activities" | "name">("requiredHours");
  const [specialtyDirection, setSpecialtyDirection] = useState<"asc" | "desc">("desc");
  const [specialtyPage, setSpecialtyPage] = useState(0);
  const [selectedSpecialty, setSelectedSpecialty] = useState<string | null>(null);
  const [specialtyMenu, setSpecialtyMenu] = useState<{ code: string; top: number; left: number } | null>(null);
  const specialtyMenuRef = useRef<HTMLDivElement>(null);
  const specialtyMenuTrigger = useRef<HTMLButtonElement | null>(null);
  const specialtyDialogRef = useRef<HTMLDivElement>(null);
  const hhReady = canPlan && data.validTeam;
  const corrective = portfolio(data.pending, ["E"]);
  const correctiveKnown = totalKnown && data.periodFilterActive;
  const activeSpecialties = props.specialtyResources.filter(row => row.activities > 0);
  const shortageCount = activeSpecialties.filter(row => row.requiredHours !== null
    && row.availableHours !== null && !row.missingEstimates && row.requiredHours > row.availableHours).length;
  const filteredSpecialties = filterSpecialtyResources(activeSpecialties, specialtySearch, specialtyFilter, specialtySort, specialtyDirection);
  const specialtyPages = Math.max(1, Math.ceil(filteredSpecialties.length / 9));
  const currentSpecialtyPage = Math.min(specialtyPage, specialtyPages - 1);
  const specialtyPageNumbers = [...new Set([0, currentSpecialtyPage - 1, currentSpecialtyPage, currentSpecialtyPage + 1, specialtyPages - 1])]
    .filter(index => index >= 0 && index < specialtyPages).sort((left, right) => left - right);
  const visibleSpecialties = filteredSpecialties.slice(currentSpecialtyPage * 9, currentSpecialtyPage * 9 + 9);
  const specialtyMaximum = Math.max(1, ...activeSpecialties.flatMap(row => [row.requiredHours ?? 0, row.availableHours ?? 0]));
  const selectedSpecialtyRow = activeSpecialties.find(row => row.code === selectedSpecialty);
  const selectedSpecialtyOrders = selectedSpecialty ? data.pending.filter(order => plannedLabor(order).some(row => row.craft === selectedSpecialty)) : [];
  useEffect(() => {
    if (!specialtyMenu) return;
    specialtyMenuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Element && (specialtyMenuRef.current?.contains(event.target)
          || event.target.closest("[data-specialty-menu-trigger]"))) return;
      setSpecialtyMenu(null);
    };
    const closeWithEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setSpecialtyMenu(null); };
    const closeOnScroll = () => setSpecialtyMenu(null);
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeWithEscape);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeWithEscape);
      window.removeEventListener("scroll", closeOnScroll, true);
      specialtyMenuTrigger.current?.focus();
    };
  }, [specialtyMenu]);
  useEffect(() => {
    if (!selectedSpecialty) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    specialtyDialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setSelectedSpecialty(null); return; }
      if (event.key !== "Tab") return;
      const buttons = Array.from(specialtyDialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      if (previous?.isConnected) previous.focus();
      else specialtyMenuTrigger.current?.focus();
    };
  }, [selectedSpecialty]);
  function sortSpecialties(key: typeof specialtySort) {
    setSpecialtySort(key); setSpecialtyDirection(key === specialtySort && specialtyDirection === "desc" ? "asc" : "desc");
    setSpecialtyPage(0); setSpecialtyMenu(null);
  }
  async function exportIndicator(kind: IndicatorExport, specialtyCodes?: string[]) {
    if (exporting) return;
    setExporting(kind); setLastExport(kind); setExportError(""); setExportMessage("");
    try {
      await props.onExportOrders(kind, specialtyCodes);
      setExportMessage("Arquivo Excel preparado para download.");
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : "Não foi possível gerar o Excel.");
    } finally { setExporting(null); }
  }
  return (
    <div className="space-y-5">
      <section className="pcm-panel overflow-hidden" aria-label="Indicadores do período">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-white/10 px-5 py-4">
          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">Leitura da carteira</p>
            <h2 className="mt-1 text-sm font-semibold text-white">Indicadores do período</h2></div>
          <span className="text-[10px] text-slate-500">{data.periodFilterActive ? "PM e corretivas · filtro de datas aplicado" : "Informe datas para calcular o período"}</span>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6">
        {([
          { title: "Ordens no período", value: totalKnown ? formatNumber(data.pending.length) : "—", unit: "OTs", note: data.periodFilterActive ? `${data.sectorPending.length - data.pending.length} fora do intervalo` : "Defina um período válido", icon: ClipboardCheck, color: "text-info", exportKind: "periodo" },
          { title: "HH disponível", value: hhReady ? formatNumber(data.availableHours) : "—", unit: "h", note: hhReady ? "Equipe salva · período atual" : "Defina a mão de obra", icon: UsersRound, color: "text-success" },
          { title: "HH necessário", value: totalKnown ? formatNumber(data.neededHours) : "—", unit: "h", note: data.missingHours ? `${data.missingHours} OTs do período sem HH · soma parcial` : "Estimativa das OTs no período", icon: Clock3, color: "text-warning" },
          { title: "Backlog estimado", value: hhReady && totalKnown ? formatNumber(data.backlogDays) : "—", unit: "dias", note: "HH carteira ÷ cap. média/dia civil", icon: Layers3, color: "text-primary", exportKind: "backlog" },
          { title: "Ordens corretivas", value: correctiveKnown ? formatNumber(corrective.count) : "—", unit: "OTs", note: correctiveKnown ? "Tipo E · período confirmado" : "Confirme o período do planejamento", icon: Wrench, color: "text-info", exportKind: "corretivas" },
          { title: "H×H das corretivas", value: correctiveKnown && (!corrective.count || corrective.missingHours < corrective.count) ? formatNumber(corrective.hours) : "—", unit: "H×H", note: !correctiveKnown ? "Confirme o período do planejamento" : corrective.missingHours ? `${corrective.missingHours} corretiva(s) sem estimativa · soma parcial` : "Estimativa coletada · tipo E", icon: Clock3, color: corrective.missingHours ? "text-warning" : "text-info" },
        ] satisfies { title: string; value: string; unit: string; note: string; icon: LucideIcon; color: string; exportKind?: IndicatorExport }[]).map((metric, index) => {
          const Icon = metric.icon;
          const exportKind = "exportKind" in metric ? metric.exportKind : undefined;
          return <motion.div key={metric.title} initial={reducedMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: index * 0.03 }} className="min-w-0 border-b border-r border-white/10 p-4 last:border-r-0 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2"><dt className="text-xs font-medium text-slate-400">{metric.title}</dt>
              <span className="flex shrink-0 items-center gap-2"><Icon size={16} className={metric.color} />
                {exportKind && <Tooltip content={`Baixar Excel · ${metric.title}`}><button type="button"
                  aria-label={`Baixar Excel de ${metric.title}`} aria-busy={exporting === exportKind}
                  disabled={exporting !== null || !totalKnown || !data.periodFilterActive || !(exportKind === "corretivas" ? corrective.count : data.pending.length)}
                  onClick={() => void exportIndicator(exportKind)}
                  className="grid h-8 w-8 place-items-center rounded-md border border-border bg-surface text-primary transition hover:border-primary hover:bg-primary/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40">
                  {exporting === exportKind ? <RefreshCw size={14} className="animate-spin" /> : <Download size={15} />}
                </button></Tooltip>}
              </span>
            </div>
            <dd className="whitespace-nowrap text-2xl font-semibold text-white">{metric.value}<span className="ml-1 text-xs font-normal text-slate-500">{metric.unit}</span></dd>
            <p className="mt-2 min-h-7 text-[10px] leading-relaxed text-slate-500">{metric.note}</p>
          </motion.div>;
        })}
        </dl>
        {lastExport !== "especialidades" && exportError && <p role="alert" className="border-t border-border px-5 py-3 text-xs text-danger">{exportError}</p>}
        {lastExport !== "especialidades" && exportMessage && <p role="status" className="border-t border-border px-5 py-3 text-xs text-success">{exportMessage}</p>}
      </section>
      <section className="specialty-panel" aria-label="Atividades e recursos por especialidade">
        <header className="specialty-header">
          <h2><Wrench size={18} aria-hidden="true" /> Demanda e capacidade por especialidade</h2>
          <div className="specialty-header-status">
            <span>{formatNumber(activeSpecialties.length)} especialidades com OTs</span>
            {shortageCount > 0 && <span className="specialty-warning"><AlertTriangle size={14} aria-hidden="true" /> {shortageCount} com déficit</span>}
          </div>
        </header>
        <div className="specialty-toolbar">
          <label className="specialty-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Buscar especialidade</span>
            <input type="search" value={specialtySearch} placeholder="Buscar especialidade..."
              onChange={event => { setSpecialtySearch(event.target.value); setSpecialtyPage(0); setSpecialtyMenu(null); }} />
          </label>
          <div className="specialty-toolbar-actions">
            <label className="specialty-filter"><span className="sr-only">Filtrar especialidades por status</span>
              <select value={specialtyFilter} onChange={event => { setSpecialtyFilter(event.target.value as typeof specialtyFilter); setSpecialtyPage(0); setSpecialtyMenu(null); }}>
                <option value="all">Todas as especialidades</option><option value="available">Disponíveis</option><option value="deficit">Com déficit</option>
                <option value="partial">Estimativa parcial</option><option value="unconfirmed">Equipe não confirmada</option>
              </select>
            </label>
            <div className="specialty-view-switch" role="group" aria-label="Visualização das especialidades">
              <button type="button" aria-pressed={specialtyView === "table"} onClick={() => setSpecialtyView("table")}><Table2 size={15} /> Tabela</button>
              <button type="button" aria-pressed={specialtyView === "chart"} onClick={() => setSpecialtyView("chart")}><BarChart3 size={15} /> Gráfico</button>
            </div>
            <button type="button" className="specialty-export" title="Exportar OTs das especialidades filtradas"
              disabled={!!exporting || !totalKnown || !data.periodFilterActive || !filteredSpecialties.length}
              onClick={() => void exportIndicator("especialidades", filteredSpecialties.map(row => row.code))}>
              {exporting === "especialidades" ? <RefreshCw size={15} className="animate-spin" /> : <Download size={15} />} Exportar
            </button>
          </div>
        </div>
        {!!props.preparationPending && <p className="specialty-notice"><AlertTriangle size={15} aria-hidden="true" /> {props.preparationPending} OT(s) com Preparação pendente; demanda ainda parcial.</p>}
        {loading ? <div className="specialty-loading" role="status" aria-label="Carregando especialidades">
          {[0, 1, 2].map(index => <div key={index} className="specialty-skeleton"><span /><span /><span /></div>)}
          <span className="sr-only">Carregando especialidades...</span>
        </div>
          : !data.periodFilterActive ? <div className="specialty-empty"><CalendarDays size={24} aria-hidden="true" /><p>Confirme a data de planejamento para consultar as especialidades do período.</p></div>
            : !activeSpecialties.length ? <div className="specialty-empty"><ClipboardCheck size={24} aria-hidden="true" /><p>Nenhuma especialidade com OTs no período. Confira a coleta da Preparação.</p></div>
              : !filteredSpecialties.length ? <div className="specialty-empty"><Search size={22} /><p>Nenhuma especialidade encontrada.</p><button type="button" className="specialty-clear" onClick={() => { setSpecialtySearch(""); setSpecialtyFilter("all"); setSpecialtyPage(0); }}>Limpar filtros</button></div>
                : specialtyView === "chart" ? <div className="specialty-chart">
                  <ParetoChart title="Demanda x capacidade · H×H" includeZero showTable={false}
                    demandColor="rgb(var(--primary))" capacityColor="rgb(var(--muted-foreground) / .6)"
                    items={filteredSpecialties.filter(row => row.requiredHours !== null).map(row => ({
                      label: row.missingEstimates ? `${row.name} (parcial)` : row.name, value: row.requiredHours!, availableHours: row.availableHours,
                    }))} />
                  {filteredSpecialties.some(row => row.requiredHours === null) && <p className="specialty-notice">Especialidades sem estimativa de H×H permanecem disponíveis na tabela.</p>}
                </div> : <div className="specialty-table-scroll" tabIndex={0} aria-label="Tabela de especialidades com rolagem horizontal" onScroll={() => setSpecialtyMenu(null)}>
                <table className="specialty-table">
                  <caption className="sr-only">Demanda e disponibilidade por especialidade no período confirmado</caption>
                  <thead><tr>
                    <th scope="col">Código</th>
                    <th scope="col" aria-sort={specialtySort === "name" ? specialtyDirection === "asc" ? "ascending" : "descending" : "none"}><button type="button" onClick={() => sortSpecialties("name")}>Especialidade {specialtySort === "name" && <ChevronDown size={12} />}</button></th>
                    <th scope="col" aria-sort={specialtySort === "activities" ? specialtyDirection === "asc" ? "ascending" : "descending" : "none"}><button type="button" onClick={() => sortSpecialties("activities")}>Atividades {specialtySort === "activities" && <ChevronDown size={12} />}</button><span>Qtd de OTs</span></th>
                    <th scope="col" aria-sort={specialtySort === "requiredHours" ? specialtyDirection === "asc" ? "ascending" : "descending" : "none"}><button type="button" onClick={() => sortSpecialties("requiredHours")}>Demanda {specialtySort === "requiredHours" && <ChevronDown size={12} />}</button><span>H×H</span></th>
                    <th scope="col">Profissionais<span>Equipe salva</span></th>
                    <th scope="col" aria-sort={specialtySort === "availableHours" ? specialtyDirection === "asc" ? "ascending" : "descending" : "none"}><button type="button" onClick={() => sortSpecialties("availableHours")}>Capacidade {specialtySort === "availableHours" && <ChevronDown size={12} />}</button><span>H×H</span></th>
                    <th scope="col">Saldo<span>H×H</span></th><th scope="col">Status</th><th scope="col"><span className="sr-only">Ações</span></th>
                  </tr></thead>
                  <tbody>{visibleSpecialties.map((row, index) => {
                  const balance = row.requiredHours !== null && row.availableHours !== null && !row.missingEstimates
                    ? row.availableHours - row.requiredHours : null;
                  const status = specialtyResourceStatus(row);
                  const Icon = SPECIALTY_ICONS[row.code] ?? Wrench;
                  return <motion.tr key={row.code} initial={reducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: Math.min(index, 4) * .03 }}>
                    <td><span className="specialty-code">{row.code}</span></td>
                    <th scope="row"><button type="button" className="specialty-name" onClick={() => setSelectedSpecialty(row.code)}><Icon size={20} aria-hidden="true" /><span>{row.name}</span></button></th>
                    <td><strong className="specialty-number">{formatNumber(row.activities)}</strong><span className="specialty-unit"> OTs</span></td>
                    <td className="specialty-bar-cell"><strong className="specialty-number specialty-demand">{formatNumber(row.requiredHours)}</strong>
                      <div className="specialty-bar-group" title={`${formatNumber(row.requiredHours)} H×H de demanda · escala de 0 a ${formatNumber(specialtyMaximum)} H×H`}>
                        <div className="specialty-meter" aria-hidden="true"><span style={{ width: `${(row.requiredHours ?? 0) / specialtyMaximum * 100}%` }} /></div>
                        <span>{row.requiredHours === null ? "—" : `${formatNumber(row.requiredHours / specialtyMaximum * 100)}%`}</span>
                      </div>
                    </td>
                    <td><span className="specialty-people"><UsersRound size={14} aria-hidden="true" /><strong className="specialty-number">{formatNumber(row.availablePeople)}</strong></span></td>
                    <td className="specialty-bar-cell"><strong className="specialty-number">{formatNumber(row.availableHours)}</strong>
                      <div className="specialty-bar-group" title={`${formatNumber(row.availableHours)} H×H disponíveis · escala de 0 a ${formatNumber(specialtyMaximum)} H×H`}>
                        <div className="specialty-meter specialty-meter-capacity" aria-hidden="true"><span style={{ width: `${(row.availableHours ?? 0) / specialtyMaximum * 100}%` }} /></div>
                        <span>{row.availableHours === null ? "—" : `${formatNumber(row.availableHours / specialtyMaximum * 100)}%`}</span>
                      </div>
                    </td>
                    <td><strong className={`specialty-number specialty-balance specialty-balance-${status}`}>{balance !== null && balance > 0 ? "+" : ""}{formatNumber(balance)}</strong></td>
                    <td><span className={`specialty-status specialty-status-${status}`}>
                      {status === "available" ? <CheckCircle2 size={13} /> : status === "deficit" || status === "partial" ? <AlertTriangle size={13} /> : <Clock3 size={13} />}{SPECIALTY_STATUS[status]}
                    </span></td>
                    <td><button type="button" className="specialty-menu-trigger" data-specialty-menu-trigger aria-label={`Ações de ${row.name}`} aria-haspopup="menu" aria-expanded={specialtyMenu?.code === row.code}
                      onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); specialtyMenuTrigger.current = event.currentTarget;
                        setSpecialtyMenu(current => current?.code === row.code ? null : { code: row.code, left: Math.max(8, bounds.right - 208), top: Math.min(window.innerHeight - 108, bounds.bottom + 5) }); }}><MoreVertical size={17} /></button></td>
                  </motion.tr>;
                })}</tbody>
                </table>
              </div>}
        <footer className="specialty-footer">
          <span>Mostrando {filteredSpecialties.length ? specialtyView === "table" ? currentSpecialtyPage * 9 + 1 : 1 : 0}–{specialtyView === "table" ? Math.min((currentSpecialtyPage + 1) * 9, filteredSpecialties.length) : filteredSpecialties.length} de {filteredSpecialties.length} especialidades</span>
          {specialtyView === "table" && <nav aria-label="Paginação das especialidades" className="specialty-pagination">
            <button type="button" aria-label="Página anterior de especialidades" disabled={currentSpecialtyPage === 0} onClick={() => { setSpecialtyPage(currentSpecialtyPage - 1); setSpecialtyMenu(null); }}><ChevronLeft size={15} /></button>
            {specialtyPageNumbers.map((number, index) => <span key={number}>{index > 0 && number - specialtyPageNumbers[index - 1] > 1 && <span className="specialty-page-gap">…</span>}<button type="button" aria-label={`Página ${number + 1} de especialidades`} aria-current={number === currentSpecialtyPage ? "page" : undefined} onClick={() => { setSpecialtyPage(number); setSpecialtyMenu(null); }}>{number + 1}</button></span>)}
            <button type="button" aria-label="Próxima página de especialidades" disabled={currentSpecialtyPage >= specialtyPages - 1} onClick={() => { setSpecialtyPage(currentSpecialtyPage + 1); setSpecialtyMenu(null); }}><ChevronRight size={15} /></button>
          </nav>}
        </footer>
        <div className="specialty-footer-note"><span>H×H do período confirmado · barras na mesma escala de {formatNumber(specialtyMaximum)} H×H</span><div className="specialty-status-legend"><span><i className="available" /> Disponível</span><span><i className="partial" /> Parcial</span><span><i className="deficit" /> Déficit</span><span><i /> Não confirmada</span></div></div>
        {lastExport === "especialidades" && exportError && <p role="alert" className="specialty-notice">{exportError}</p>}
        {lastExport === "especialidades" && exportMessage && <p role="status" className="specialty-export-message">{exportMessage}</p>}
      </section>
      {specialtyMenu && <div ref={specialtyMenuRef} role="menu" aria-label="Ações da especialidade" className="specialty-action-menu" style={{ top: specialtyMenu.top, left: specialtyMenu.left }}
        onKeyDown={event => { if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return; event.preventDefault(); const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")); const index = buttons.indexOf(document.activeElement as HTMLButtonElement); buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus(); }}>
        <button type="button" role="menuitem" onClick={() => { setSelectedSpecialty(specialtyMenu.code); setSpecialtyMenu(null); }}><Eye size={15} /> Ver atividades</button>
        <button type="button" role="menuitem" disabled={!!exporting} onClick={() => { void exportIndicator("especialidades", [specialtyMenu.code]); setSpecialtyMenu(null); }}><Download size={15} /> Baixar OTs em Excel</button>
      </div>}
      {selectedSpecialtyRow && <div className="specialty-detail-overlay" onClick={event => { if (event.target === event.currentTarget) setSelectedSpecialty(null); }}>
        <div ref={specialtyDialogRef} role="dialog" aria-modal="true" aria-labelledby="specialty-order-dialog-title" className="specialty-detail-dialog">
          <header><div><h2 id="specialty-order-dialog-title">{selectedSpecialtyRow.name}</h2><p>{selectedSpecialtyOrders.length} OT(s) · especialidade {selectedSpecialtyRow.code}</p></div><button type="button" aria-label="Fechar atividades da especialidade" onClick={() => setSelectedSpecialty(null)}><X size={20} /></button></header>
          <div className="specialty-detail-scroll"><table><caption className="sr-only">OTs da especialidade no período confirmado</caption><thead><tr><th>OT</th><th>Descrição</th><th>Tipo</th><th>Status</th><th>H×H na Preparação</th></tr></thead><tbody>
            {selectedSpecialtyOrders.map(order => <tr key={`${order.siteid}:${order.wonum}`}><th scope="row">{order.wonum}</th><td>{cellText(order, "description")}</td><td>{cellText(order, "worktype")}</td><td>{order.status}</td><td>{plannedLabor(order).filter(row => row.craft === selectedSpecialty).map(row => row.hours || "—").join(" + ")}</td></tr>)}
          </tbody></table></div>
          <footer><button type="button" className="pcm-small-button" onClick={() => setSelectedSpecialty(null)}>Fechar</button><button type="button" className="pcm-primary-button" disabled={!!exporting || !selectedSpecialtyOrders.length} onClick={() => void exportIndicator("especialidades", [selectedSpecialtyRow.code])}><Download size={15} /> Baixar OTs em Excel</button></footer>
        </div>
      </div>}
      <style jsx>{`
        .specialty-panel {
          width: 100%; min-width: 0; background: rgb(var(--surface)); border: 1px solid rgb(var(--border)); border-radius: 6px; color: rgb(var(--foreground));
        }
        .specialty-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 18px; }
        .specialty-header h2 { display: flex; align-items: center; gap: 9px; margin: 0; font-size: 15px; font-weight: 650; line-height: 22px; }
        .specialty-header-status { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; font-size: 11px; color: rgb(var(--muted-foreground)); }
        .specialty-warning { display: inline-flex; align-items: center; gap: 6px; color: rgb(var(--warning)); }
        .specialty-toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 18px; border-block: 1px solid rgb(var(--border)); }
        .specialty-search { display: flex; flex: 1 1 230px; max-width: 340px; align-items: center; gap: 8px; min-width: 0; padding: 0 10px; height: 34px; border: 1px solid rgb(var(--border)); border-radius: 4px; color: rgb(var(--muted-foreground)); background: rgb(var(--background)); }
        .specialty-search input { width: 100%; min-width: 0; height: 100%; border: 0; outline: none; background: transparent; color: rgb(var(--foreground)); font-size: 12px; }
        .specialty-search:focus-within { outline: 2px solid rgb(var(--primary)); outline-offset: 2px; }
        .specialty-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
        .specialty-filter select { height: 34px; max-width: 100%; padding: 0 8px; border: 1px solid rgb(var(--border)); border-radius: 4px; background: rgb(var(--surface)); color: rgb(var(--foreground)); font-size: 11px; }
        .specialty-view-switch { display: flex; padding: 2px; height: 34px; border: 1px solid rgb(var(--border)); border-radius: 4px; background: rgb(var(--muted) / .4); }
        .specialty-view-switch button { display: flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 3px; color: rgb(var(--muted-foreground)); font-size: 11px; }
        .specialty-view-switch button[aria-pressed="true"] { background: rgb(var(--surface)); color: rgb(var(--foreground)); box-shadow: 0 1px 3px rgb(var(--shadow-color) / 0.12); }
        .specialty-export { display: flex; justify-content: center; align-items: center; gap: 7px; height: 34px; padding: 0 13px; border: 1px solid rgb(var(--border)); border-radius: 4px; background: rgb(var(--surface)); font-size: 11px; font-weight: 600; }
        .specialty-panel button:disabled, .specialty-action-menu button:disabled { opacity: .4; cursor: not-allowed; }
        .specialty-panel button:focus-visible, .specialty-filter select:focus-visible, .specialty-action-menu button:focus-visible, .specialty-detail-dialog button:focus-visible { outline: 2px solid rgb(var(--primary)); outline-offset: 2px; }
        .specialty-table-scroll { width: 100%; overflow-x: auto; }
        .specialty-table { width: 100%; min-width: 1010px; table-layout: fixed; border-collapse: collapse; font-size: 12px; }
        .specialty-table thead { background: rgb(var(--muted) / .35); }
        .specialty-table thead th { height: 54px; padding: 8px 12px; text-align: left; font-size: 11px; font-weight: 600; border-bottom: 1px solid rgb(var(--border)); }
        .specialty-table thead th > span:not(.sr-only) { display: block; margin-top: 2px; color: rgb(var(--muted-foreground)); font-size: 10px; font-weight: 400; }
        .specialty-table thead button { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
        .specialty-table thead th[aria-sort="ascending"] :global(svg) { transform: rotate(180deg); }
        .specialty-table thead th:first-child { width: 7%; }
        .specialty-table thead th:nth-child(2) { width: 23%; }
        .specialty-table thead th:nth-child(3) { width: 9%; }
        .specialty-table thead th:nth-child(4), .specialty-table thead th:nth-child(6) { width: 13%; }
        .specialty-table thead th:nth-child(5) { width: 10%; }
        .specialty-table thead th:nth-child(7) { width: 9%; }
        .specialty-table thead th:nth-child(8) { width: 12%; }
        .specialty-table thead th:last-child { width: 4%; }
        .specialty-table tbody td, .specialty-table tbody th { height: 53px; padding: 7px 12px; text-align: left; border-bottom: 1px solid rgb(var(--border) / .65); }
        .specialty-table tbody :global(tr:hover) { background: rgb(var(--primary) / .035); }
        .specialty-code { display: inline-block; padding: 3px 6px; border: 1px solid rgb(var(--border)); border-radius: 4px; background: rgb(var(--muted) / .3); color: rgb(var(--muted-foreground)); font-size: 10px; font-variant-numeric: tabular-nums; }
        .specialty-name { display: flex; align-items: center; gap: 10px; width: 100%; font-size: 12px; font-weight: 600; text-align: left; }
        .specialty-name :global(svg) { flex-shrink: 0; color: rgb(var(--muted-foreground)); }
        .specialty-name span { overflow-wrap: anywhere; }
        .specialty-name:hover span { color: rgb(var(--primary)); text-decoration: underline; text-underline-offset: 3px; }
        .specialty-number { font-weight: 600; font-variant-numeric: tabular-nums; }
        .specialty-unit { color: rgb(var(--muted-foreground)); font-size: 10px; }
        .specialty-demand { color: rgb(var(--info)); }
        .specialty-people { display: inline-flex; align-items: center; gap: 7px; }
        .specialty-people :global(svg) { color: rgb(var(--muted-foreground)); }
        .specialty-bar-group { display: flex; align-items: center; gap: 6px; margin-top: 3px; }
        .specialty-bar-group > span { min-width: 34px; font-size: 9px; color: rgb(var(--muted-foreground)); text-align: right; font-variant-numeric: tabular-nums; }
        .specialty-meter { flex: 1; height: 4px; overflow: hidden; background: rgb(var(--primary) / .08); border-radius: 2px; }
        .specialty-meter > span { display: block; height: 100%; border-radius: inherit; background: rgb(var(--primary)); }
        .specialty-meter-capacity { background: rgb(var(--muted-foreground) / .08); }
        .specialty-meter-capacity > span { background: rgb(var(--muted-foreground) / .6); }
        .specialty-balance { font-size: 13px; white-space: nowrap; }
        .specialty-balance-available { color: rgb(var(--success)); }
        .specialty-balance-deficit { color: rgb(var(--danger)); }
        .specialty-status { display: inline-flex; align-items: center; gap: 5px; padding: 3px 6px; border: 1px solid rgb(var(--border)); border-radius: 4px; font-size: 10px; line-height: 15px; white-space: nowrap; color: rgb(var(--muted-foreground)); }
        .specialty-status-available { color: rgb(var(--success)); border-color: rgb(var(--success) / .25); background: rgb(var(--success) / .06); }
        .specialty-status-deficit { color: rgb(var(--danger)); border-color: rgb(var(--danger) / .25); background: rgb(var(--danger) / .06); }
        .specialty-status-partial { color: rgb(var(--warning)); border-color: rgb(var(--warning) / .25); background: rgb(var(--warning) / .06); }
        .specialty-menu-trigger { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 4px; color: rgb(var(--muted-foreground)); }
        .specialty-menu-trigger:hover, .specialty-menu-trigger[aria-expanded="true"] { background: rgb(var(--muted)); color: rgb(var(--foreground)); }
        .specialty-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 12px 18px; color: rgb(var(--muted-foreground)); font-size: 11px; line-height: 16px; }
        .specialty-pagination, .specialty-pagination > span { display: inline-flex; align-items: center; gap: 4px; }
        .specialty-pagination button { display: grid; place-items: center; height: 28px; min-width: 28px; border: 1px solid rgb(var(--border)); border-radius: 4px; font-size: 11px; }
        .specialty-pagination button[aria-current="page"] { border-color: rgb(var(--primary)); background: rgb(var(--primary)); color: rgb(var(--primary-foreground)); }
        .specialty-page-gap { padding: 0 3px; }
        .specialty-footer-note { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding: 10px 18px; border-top: 1px solid rgb(var(--border)); color: rgb(var(--muted-foreground)); font-size: 10px; }
        .specialty-status-legend, .specialty-status-legend > span { display: inline-flex; align-items: center; gap: 6px; }
        .specialty-status-legend { flex-wrap: wrap; gap: 12px; }
        .specialty-status-legend i { width: 6px; height: 6px; border-radius: 50%; background: rgb(var(--muted-foreground)); }
        .specialty-status-legend .available { background: rgb(var(--success)); }
        .specialty-status-legend .partial { background: rgb(var(--warning)); }
        .specialty-status-legend .deficit { background: rgb(var(--danger)); }
        .specialty-empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 12px; padding: 40px 24px; color: rgb(var(--muted-foreground)); font-size: 13px; }
        .specialty-empty p { margin: 0; }
        .specialty-clear { color: rgb(var(--primary)); text-decoration: underline; }
        .specialty-notice, .specialty-export-message { display: flex; gap: 8px; align-items: center; margin: 0; padding: 12px 18px; color: rgb(var(--warning)); background: rgb(var(--warning) / .05); font-size: 12px; }
        .specialty-export-message { color: rgb(var(--success)); background: rgb(var(--success) / .05); }
        .specialty-loading { padding: 8px 18px; }
        .specialty-skeleton { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 30px; padding: 18px 0; border-bottom: 1px solid rgb(var(--border)); }
        .specialty-skeleton span { height: 18px; border-radius: 4px; background: rgb(var(--muted)); animation: specialty-skeleton-fade 1.4s ease-in-out infinite alternate; }
        .specialty-chart { padding: 18px; }
        .specialty-chart :global(section) { border: 0; border-radius: 0; background: transparent; padding: 0; }
        .specialty-chart :global(.text-white), .specialty-chart :global(.text-slate-200), .specialty-chart :global(.text-slate-300) { color: rgb(var(--foreground)); }
        .specialty-chart :global(.text-slate-400), .specialty-chart :global(.text-slate-500) { color: rgb(var(--muted-foreground)); }
        .specialty-action-menu { position: fixed; z-index: 80; width: 208px; padding: 5px; border: 1px solid rgb(var(--border)); border-radius: 6px; background: rgb(var(--surface)); color: rgb(var(--foreground)); box-shadow: 0 8px 24px rgb(var(--shadow-color) / 0.2); }
        .specialty-action-menu button { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 36px; padding: 8px; border-radius: 3px; font-size: 12px; text-align: left; }
        .specialty-action-menu button:hover { background: rgb(var(--muted)); }
        .specialty-detail-overlay { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center; padding: 20px; background: rgb(var(--michelin-black) / 0.4); }
        .specialty-detail-dialog { display: flex; flex-direction: column; width: min(840px, 100%); max-height: 85dvh; border: 1px solid rgb(var(--border)); border-radius: 6px; background: rgb(var(--surface)); color: rgb(var(--foreground)); box-shadow: 0 12px 48px rgb(var(--shadow-color) / 0.3); }
        .specialty-detail-dialog header, .specialty-detail-dialog footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px; }
        .specialty-detail-dialog header { border-bottom: 1px solid rgb(var(--border)); }
        .specialty-detail-dialog header > div { min-width: 0; }
        .specialty-detail-dialog h2 { font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
        .specialty-detail-dialog header p { margin-top: 4px; color: rgb(var(--muted-foreground)); font-size: 11px; }
        .specialty-detail-dialog header button { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; }
        .specialty-detail-dialog footer { justify-content: flex-end; flex-wrap: wrap; border-top: 1px solid rgb(var(--border)); }
        .specialty-detail-scroll { min-height: 0; overflow: auto; }
        .specialty-detail-scroll table { width: 100%; min-width: 580px; border-collapse: collapse; text-align: left; font-size: 12px; }
        .specialty-detail-scroll thead { position: sticky; top: 0; background: rgb(var(--surface)); }
        .specialty-detail-scroll th, .specialty-detail-scroll td { padding: 10px 12px; border-bottom: 1px solid rgb(var(--border)); }
        .specialty-detail-scroll td:nth-child(2) { min-width: 230px; overflow-wrap: anywhere; }
        @keyframes specialty-skeleton-fade { from { opacity: .4; } to { opacity: .85; } }
        @media (max-width: 620px) {
          .specialty-header, .specialty-toolbar, .specialty-footer, .specialty-footer-note { padding-inline: 12px; }
          .specialty-header h2 { font-size: 14px; }
          .specialty-search { max-width: none; flex-basis: 100%; }
          .specialty-toolbar-actions { width: 100%; gap: 8px; }
          .specialty-filter { flex: 1 1 100%; }
          .specialty-filter select { width: 100%; }
          .specialty-export { margin-left: auto; }
          .specialty-detail-overlay { padding: 10px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .specialty-skeleton span { animation: none; }
        }
      `}</style>
    </div>
  );
}
