import Head from "next/head";
import { useRouter } from "next/router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, CalendarDays, CheckCircle2, ChevronRight, LoaderCircle, RefreshCw, Search, Settings2, Star, UsersRound } from "lucide-react";
import LaborPlanningModal from "@/components/LaborPlanningModal";
import PlanningDateInput from "@/components/PlanningDateInput";
import { PcmPlanningControls, type IndicatorExport } from "@/components/PcmCommandCenter";
import PcmOrderSelection from "@/components/PcmOrderSelection";
import PlanningWorkflowSteps from "@/components/PlanningWorkflowSteps";
import BrandSignature from "@/components/BrandSignature";
import { addSelectedOrdersToPlan, applyBmaPlanningImport, createReverseWorkPlan, createWorkPlan, exportPortfolio, getBmaPageMonitor, getWorkPlan, orderKey, saveWorkPlan, startBmaPreparationCollection, startBmaSelectedPlanningCheck, stopBmaPageMonitor, updateWorkPlanTeam, type BmaPageMonitor, type WorkPlan } from "@/services/pcm";
import {
  listarOrdensTrabalho, listarMaoDeObra, listarEquipesSalvas, excluirEquipeNomeada, salvarEquipeNomeada,
  obterCalendarioTurnos, obterEquipe, salvarEquipe,
  type CalendarioTurnos, type EquipeSalva, type MaoDeObra, type OrdemTrabalho,
  type PlanejamentoEquipe,
} from "@/services/api";
import { chaveExecutante, configurarDiasDisponiveis, equipeDefinida, formatPlannerIdentity, periodoValido, reutilizarEquipe } from "@/utils/laborPlanning";
import { buildDashboard, daysBetween, formatNumber, numericField, preparationOrders, selectedPreparationOrders } from "@/utils/pcmDashboard";
import { isSelectionStatusAllowed } from "@/utils/orderFilters";
import { plannedLabor } from "@/utils/plannedLabor";

type ResourceSelectionDraft = { setores: string[]; inicio: string; fim: string; orderKeys: string[]; preparadorId?: string | null; planejador?: string; planningMonitorId?: string | null };
type PlanejamentoOtsPageProps = { sectors?: string[]; planId?: string; mode?: "selection" | "resources"; onPlanCreated?: (planId: string) => void };
const RESOURCE_SELECTION_DRAFT_KEY = "pcm-resource-selection-draft";
const SELECTION_PERIOD_KEY = "pcm-selection-period";

type SelectionPeriod = { setores: string[]; inicio: string; fim: string };

function readSelectionPeriod(sectors: string[]): SelectionPeriod | null {
  try {
    const raw = window.sessionStorage.getItem(SELECTION_PERIOD_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<SelectionPeriod>;
    if (!Array.isArray(value.setores) || typeof value.inicio !== "string" || typeof value.fim !== "string") return null;
    if (value.setores.length !== sectors.length || !value.setores.every((sector) => sectors.includes(sector))) return null;
    return { setores: value.setores, inicio: value.inicio, fim: value.fim };
  } catch { return null; }
}

function readResourceSelectionDraft(): ResourceSelectionDraft | null {
  try {
    const raw = window.sessionStorage.getItem(RESOURCE_SELECTION_DRAFT_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ResourceSelectionDraft>;
    if (!Array.isArray(value.setores) || !Array.isArray(value.orderKeys)
      || typeof value.inicio !== "string" || typeof value.fim !== "string") return null;
    return { setores: value.setores, inicio: value.inicio, fim: value.fim, orderKeys: value.orderKeys,
      preparadorId: typeof value.preparadorId === "string" ? value.preparadorId : null,
      planejador: typeof value.planejador === "string" ? value.planejador : "",
      planningMonitorId: typeof value.planningMonitorId === "string" ? value.planningMonitorId : null };
  } catch {
    return null;
  }
}

export default function PlanejamentoOtsPage({ sectors: sectorsProp, planId, mode = "selection", onPlanCreated }: PlanejamentoOtsPageProps = {}) {
  const router = useRouter();
  const routeSectors = useMemo(() => {
    const raw = router.query.setor;
    return Array.isArray(raw) ? raw : raw ? [raw] : [];
  }, [router.query.setor]);
  const sectors = sectorsProp ?? routeSectors;
  const [orders, setOrders] = useState<OrdemTrabalho[]>([]);
  const [labor, setLabor] = useState<MaoDeObra | null>(null);
  const [calendar, setCalendar] = useState<CalendarioTurnos | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [capacityError, setCapacityError] = useState("");
  const [teamError, setTeamError] = useState("");
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [confirmedPeriod, setConfirmedPeriod] = useState<{ inicio: string; fim: string } | null>(null);
  const [periodUpdating, setPeriodUpdating] = useState(false);
  const periodAttempt = useRef("");
  const [savedTeam, setSavedTeam] = useState<PlanejamentoEquipe | null>(null);
  const [existingPlan, setExistingPlan] = useState<WorkPlan | null>(null);
  const [savedTeamName, setSavedTeamName] = useState("");
  const [savedTeams, setSavedTeams] = useState<EquipeSalva[]>([]);
  const [savedTeamsError, setSavedTeamsError] = useState("");
  const [applyingSavedTeam, setApplyingSavedTeam] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [teamToEdit, setTeamToEdit] = useState<EquipeSalva | null>(null);
  const [manualTeamOpen, setManualTeamOpen] = useState(false);
  const [manualTeamName, setManualTeamName] = useState("");
  const [manualTeamPlanner, setManualTeamPlanner] = useState("");
  const [manualTeamSearch, setManualTeamSearch] = useState("");
  const [manualTeamMembers, setManualTeamMembers] = useState<string[]>([]);
  const [manualTeamLabor, setManualTeamLabor] = useState<MaoDeObra | null>(null);
  const [deletingSavedTeamName, setDeletingSavedTeamName] = useState("");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [tv, setTv] = useState(false);
  const [loadedScope, setLoadedScope] = useState("");
  const [collectionMonitorId, setCollectionMonitorId] = useState<string | null>(null);
  const [collectionMonitor, setCollectionMonitor] = useState<BmaPageMonitor | null>(null);
  const [collectionStarting, setCollectionStarting] = useState(false);
  const [collectionError, setCollectionError] = useState("");
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [selectedOrderKeys, setSelectedOrderKeys] = useState<string[]>([]);
  const [preparadorId, setPreparadorId] = useState<string | null>(null);
  const [resourceDraft, setResourceDraft] = useState<ResourceSelectionDraft | null>(null);
  const [resourceDraftReady, setResourceDraftReady] = useState(false);
  const [resourceSendPending, setResourceSendPending] = useState(false);
  const [collectionDialogOpen, setCollectionDialogOpen] = useState(false);
  const [collectionReady, setCollectionReady] = useState(false);
  const [resourceWorkflowStep, setResourceWorkflowStep] = useState<"specialties" | "planning">("specialties");
  const [plannerDialogOpen, setPlannerDialogOpen] = useState(false);
  const [plannerSelection, setPlannerSelection] = useState("");
  const [plannerIdentity, setPlannerIdentity] = useState("");
  const [plannerDialogError, setPlannerDialogError] = useState("");
  const planningCheckStartedFor = useRef<string | null>(null);
  const resourceDraftStart = resourceDraft?.inicio;
  const resourceDraftEnd = resourceDraft?.fim;
  const scope = JSON.stringify(sectors);
  useEffect(() => {
    const refreshSavedTeams = () => {
      void listarEquipesSalvas(sectors).then((teams) => {
        setSavedTeams(teams);
        setSavedTeamName((current) => teams.some((team) => team.nome === current) ? current : "");
        setSavedTeam((current) => teams.length ? current : null);
      }).catch((reason: unknown) => {
        setSavedTeamsError(reason instanceof Error ? reason.message : "Falha ao atualizar a lista de equipes salvas.");
      });
    };
    window.addEventListener("bma:teams-changed", refreshSavedTeams);
    return () => window.removeEventListener("bma:teams-changed", refreshSavedTeams);
  }, [scope, sectors]);

  useEffect(() => {
    const openManualTeam = () => {
      setManualTeamName("");
      setManualTeamPlanner("");
      setManualTeamSearch("");
      setManualTeamMembers([]);
      setManualTeamOpen(true);
      void listarMaoDeObra([]).then(setManualTeamLabor).catch(() => setManualTeamLabor(labor));
    };
    window.addEventListener("bma:open-manual-team", openManualTeam);
    return () => window.removeEventListener("bma:open-manual-team", openManualTeam);
  }, []);
  useEffect(() => {
    const stored = readResourceSelectionDraft();
    const sameSectors = !!stored && stored.setores.length === sectors.length
      && stored.setores.every((sector) => sectors.includes(sector));
    const draft = sameSectors ? stored : null;
    setResourceDraft(draft);
    setPreparadorId(draft?.preparadorId ?? null);
    setPlannerIdentity(draft?.planejador ?? "");
    if (draft && (planId || mode === "resources")) {
      setSelectedOrderKeys(draft.orderKeys);
      setInicio(draft.inicio);
      setFim(draft.fim);
      setConfirmedPeriod({ inicio: draft.inicio, fim: draft.fim });
    } else if (!planId && mode === "selection") {
      setSelectedOrderKeys([]);
      setInicio("");
      setFim("");
      setConfirmedPeriod(null);
    }
    setResourceDraftReady(true);
  }, [scope, mode]);
  useEffect(() => {
    if (!router.isReady || !resourceDraftReady) return;
    let cancelled = false;
    setLoading(true); setError(""); setTeamError(""); setCapacityError("");
    setTeamOpen(false); setTeamToEdit(null); setSavedTeam(null); setExistingPlan(null); setSavedTeamName(""); setSavedTeams([]); setSavedTeamsError("");
    setLabor(null); setCalendar(null);
    setOrders([]); setInicio(""); setFim(""); setConfirmedPeriod(null); setMessage("");
    setLoadedScope("");
    if (!sectors.length) {
      setError("Nenhum setor informado. Volte à coleta e selecione o setor de manutenção.");
      setLoading(false);
      return;
    }
    Promise.allSettled([
      listarOrdensTrabalho(sectors, ["PREPARED", "WSCH", "WFSCH"], ["E", "I", "S"]), obterEquipe(sectors), listarEquipesSalvas(sectors),
      listarMaoDeObra(sectors), obterCalendarioTurnos(), planId ? getWorkPlan(planId) : Promise.resolve(null),
    ]).then(([orderResult, teamResult, savedTeamsResult, laborResult, calendarResult, planResult]) => {
      if (cancelled) return;
      const explain = (reason: unknown) => reason instanceof Error ? reason.message : "Falha de comunicação com a API.";
      if (orderResult.status === "fulfilled") setOrders(orderResult.value);
      else setError(`Carteira: ${explain(orderResult.reason)}`);
      if (planResult.status === "fulfilled" && planResult.value) {
        setExistingPlan(planResult.value);
        setSavedTeam(planResult.value.equipe);
        const selectedKeys = planResult.value.ordens.filter((order) => {
          const requirement = planResult.value?.requisitos[orderKey(order)];
          return !!requirement?.selecionada && !requirement.na_nuvem;
        }).map(orderKey);
        setSelectedOrderKeys(selectedKeys);
        if (mode === "resources" && !resourceDraft) {
          const restoredDraft: ResourceSelectionDraft = {
            setores: planResult.value.setores,
            inicio: planResult.value.inicio,
            fim: planResult.value.fim,
            orderKeys: selectedKeys,
            preparadorId: planResult.value.preparador_id ?? null,
            planejador: planResult.value.planejador ?? "",
          };
          setResourceDraft(restoredDraft);
          setPreparadorId(restoredDraft.preparadorId ?? null);
          setPlannerIdentity(restoredDraft.planejador ?? "");
        }
        setInicio(planResult.value.inicio);
        setFim(planResult.value.fim);
        setConfirmedPeriod({ inicio: planResult.value.inicio, fim: planResult.value.fim });
      } else if (planId) {
        setTeamError(planResult.status === "rejected" ? `Planejamento atual: ${explain(planResult.reason)}` : "Planejamento atual não encontrado.");
      } else if (teamResult.status === "fulfilled") {
        setSavedTeam(teamResult.value);
        if (!planId) {
          setInicio("");
          setFim("");
          setConfirmedPeriod(null);
        } else {
          setInicio(teamResult.value?.inicio ?? "");
          setFim(teamResult.value?.fim ?? "");
          setConfirmedPeriod(teamResult.value ? { inicio: teamResult.value.inicio, fim: teamResult.value.fim } : null);
        }
      } else setTeamError(`Equipe salva: ${explain(teamResult.reason)}`);
      const selectionPeriod = readSelectionPeriod(sectors);
      if (!planId && mode === "selection" && selectionPeriod) {
        setInicio("");
        setFim("");
        setConfirmedPeriod(null);
      } else if (selectionPeriod) {
        setInicio(selectionPeriod.inicio);
        setFim(selectionPeriod.fim);
        setConfirmedPeriod({ inicio: selectionPeriod.inicio, fim: selectionPeriod.fim });
      } else if (resourceDraftStart && resourceDraftEnd && (planId || mode === "resources")) {
        setInicio(resourceDraftStart);
        setFim(resourceDraftEnd);
        setConfirmedPeriod({ inicio: resourceDraftStart, fim: resourceDraftEnd });
      }
      if (savedTeamsResult.status === "fulfilled") {
        setSavedTeams(savedTeamsResult.value);
        if (!savedTeamsResult.value.some((team) => team.nome === savedTeamName)) {
          setSavedTeamName("");
          setSavedTeam(null);
        }
      }
      else setSavedTeamsError(`Equipes salvas: ${explain(savedTeamsResult.reason)}`);
      const errors = [];
      if (laborResult.status === "fulfilled") setLabor(laborResult.value);
      else errors.push(`Efetivo: ${explain(laborResult.reason)}`);
      if (calendarResult.status === "fulfilled") setCalendar(calendarResult.value);
      else setMessage(`Calendário de referência: ${explain(calendarResult.reason)} A capacidade por dias disponíveis não depende do calendário.`);
      setCapacityError(errors.join(" "));
      setLoading(false);
      setLoadedScope(scope);
    });
    return () => { cancelled = true; };
  }, [router.isReady, sectors, scope, attempt, planId, resourceDraftReady, resourceDraftStart, resourceDraftEnd]);

  useEffect(() => {
    const toggleTv = () => setTv((current) => !current);
    const reloadData = () => setAttempt((current) => current + 1);
    window.addEventListener("pcm:toggle-tv", toggleTv);
    window.addEventListener("pcm:reload-data", reloadData);
    return () => {
      window.removeEventListener("pcm:toggle-tv", toggleTv);
      window.removeEventListener("pcm:reload-data", reloadData);
    };
  }, []);

  useEffect(() => {
    if (!collectionMonitorId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const current = await getBmaPageMonitor(collectionMonitorId);
        if (cancelled) return;
        setCollectionMonitor(current);
        if (["completed", "failed", "stopped"].includes(current.status)) {
          if (current.mode === "preparation_collection") {
            try {
              const refreshedOrders = await listarOrdensTrabalho(sectors, ["PREPARED", "WSCH", "WFSCH"], ["E", "I", "S"]);
              if (cancelled) return;
              setOrders(refreshedOrders);
              if (resourceSendPending && current.status === "completed" && !(current.failed_count ?? 0)) {
                if (planningCheckStartedFor.current !== current.monitor_id) {
                  planningCheckStartedFor.current = current.monitor_id;
                  await verifySelectedBmaPlanning(refreshedOrders);
                }
              } else if (resourceSendPending && current.failed_count) {
                setCollectionError(`${current.failed_count} OT(s) não tiveram as especialidades coletadas. Revise as falhas ou tente novamente.`);
              } else if (resourceSendPending && current.status !== "completed") {
                setCollectionError(current.message || "A coleta de especialidades não foi concluída.");
              }
            } catch (reason) {
              if (!cancelled) setCollectionError(reason instanceof Error ? reason.message : "Falha ao atualizar a carteira.");
            }
          } else if (current.mode === "planning_check" && resourceSendPending) {
            if (current.status === "completed") {
              try {
                const refreshedOrders = await listarOrdensTrabalho(sectors, ["PREPARED", "WSCH", "WFSCH"], ["E", "I", "S"]);
                if (cancelled) return;
                setOrders(refreshedOrders);
                setCollectionReady(true);
              } catch (reason) {
                if (!cancelled) setCollectionError(reason instanceof Error ? reason.message : "Falha ao atualizar a carteira após a verificação.");
              }
            } else {
              setCollectionError(current.message || "A verificação do planejamento no BMA não foi concluída.");
            }
          }
          return;
        }
      } catch (reason) {
        if (cancelled) return;
        const detail = reason instanceof Error ? reason.message : "Falha ao consultar o progresso da coleta.";
        if (detail === "Monitor BMA não encontrado.") {
          setCollectionMonitorId(null);
          setCollectionMonitor(null);
          setCollectionError("O monitor da coleta expirou ou foi reiniciado. A carteira permanece disponível para uma nova coleta.");
          return;
        }
        setCollectionError(detail);
      }
      if (!cancelled) timer = setTimeout(poll, 1200);
    };
    timer = setTimeout(poll, 800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [collectionMonitorId, sectors, resourceSendPending, selectedOrderKeys]);

  const periodApplied = !!confirmedPeriod && periodoValido(inicio, fim)
    && confirmedPeriod.inicio === inicio && confirmedPeriod.fim === fim;
  const activePeriod = confirmedPeriod && periodoValido(confirmedPeriod.inicio, confirmedPeriod.fim) ? confirmedPeriod : null;
  const samePeriod = !loading && loadedScope === scope && !!activePeriod
    && equipeDefinida(savedTeam, activePeriod.inicio, activePeriod.fim, sectors);
  const selectionOrders = useMemo(() => mode === "selection" ? orders.filter(isSelectionStatusAllowed) : orders, [mode, orders]);
  const data = useMemo(() => buildDashboard(selectionOrders, samePeriod ? savedTeam : null, labor, calendar, activePeriod, true),
    [selectionOrders, samePeriod, savedTeam, labor, calendar, activePeriod]);
  const preparationQueue = useMemo(() => preparationOrders(selectionOrders, activePeriod), [selectionOrders, activePeriod]);
  const selectedOrderSet = useMemo(() => new Set(selectedOrderKeys), [selectedOrderKeys]);
  const selectedOrders = useMemo(() => selectionOrders.filter((order) => selectedOrderSet.has(orderKey(order))), [selectionOrders, selectedOrderSet]);
  const selectedRequiredHours = useMemo(() => selectedOrders.reduce((sum, order) => sum + (numericField(order, "estlabhrs") ?? 0), 0), [selectedOrders]);
  const preparadorName = useMemo(() => preparadorId
    ? labor?.profissionais.find((person) => `${person.orgid}:${person.matricula}` === preparadorId)?.nome ?? preparadorId
    : null, [labor, preparadorId]);
  const selectedSpecialtyOrders = useMemo(() => selectedPreparationOrders(selectedOrders), [selectedOrders]);
  const selectedSpecialtyPending = selectedSpecialtyOrders.length;
  const plannerOptions = useMemo(() => {
    const options = new Map<string, { identity: string; label: string }>();
    for (const person of labor?.profissionais ?? []) {
      if (!String(person.matricula ?? "").trim() || !String(person.nome ?? "").trim()) continue;
      try {
        const identity = formatPlannerIdentity(person);
        options.set(identity, { identity, label: `${person.nome} · ${person.matricula}` });
      } catch {
        continue;
      }
    }
    return [...options.values()].sort((left, right) => left.label.localeCompare(right.label, "pt-BR"));
  }, [labor]);
  const canPlan = periodApplied && samePeriod && !teamError && !capacityError && data.validTeam;
  const canContinueResources = (resourceDraft?.orderKeys.length ?? selectedOrderKeys.length) > 0
    && (savedTeam?.executantes.length ?? 0) > 0;
  const allocatedHoursByMember = useMemo(() => {
    const hours = new Map<string, number>();
    for (const block of existingPlan?.blocos ?? []) {
      for (const memberId of block.executantes) hours.set(memberId, (hours.get(memberId) ?? 0) + block.horas);
    }
    return hours;
  }, [existingPlan]);
  const periodTeams = useMemo(() => [...new Set((savedTeam?.executantes ?? [])
    .filter((member) => member.jornada === "equipe" && member.equipe)
    .map((member) => member.equipe as number))], [savedTeam]);
  const canDefineTeam = periodApplied && !loading && !teamError && sectors.length > 0 && periodoValido(inicio, fim);
  const latestSync = orders.reduce((latest, order) => order.sincronizado_em > latest ? order.sincronizado_em : latest, "");
  const syncDate = latestSync ? new Date(latestSync) : null;
  async function persistExistingPlanTeam(nextTeam: PlanejamentoEquipe) {
    if (!planId || !existingPlan) return;
    const nextIds = new Set(nextTeam.executantes.map(chaveExecutante));
    const removedIds = new Set(existingPlan.pessoas.map((person) => person.id).filter((id) => !nextIds.has(id)));
    const affectedOrders = [...new Set(existingPlan.blocos
      .filter((block) => block.executantes.some((id) => removedIds.has(id)))
      .map((block) => block.ot))];
    if (affectedOrders.length) {
      const orderNumbers = affectedOrders.map((key) => existingPlan.ordens.find((order) => orderKey(order) === key)?.wonum ?? key);
      if (!window.confirm(`Remover integrantes devolverá todas as atividades destas OTs à carteira, para replanejamento: ${orderNumbers.join(", ")}. Deseja continuar?`)) {
        throw new Error("Alteração da equipe cancelada. Nenhuma atividade foi removida.");
      }
    }
    const updated = await updateWorkPlanTeam(existingPlan.id, existingPlan.revisao, nextTeam, affectedOrders);
    setExistingPlan(updated);
    setSavedTeam(updated.equipe);
  }
  async function exportIndicatorOrders(kind: IndicatorExport, specialtyCodes?: string[]) {
    if (!activePeriod) throw new Error("Confirme o período antes de exportar as OTs.");
    const selectedCodes = new Set(specialtyCodes ?? []);
    const rows = kind === "corretivas" ? data.corrective.rows : kind === "especialidades"
      ? data.pending.filter(order => plannedLabor(order).some(row => selectedCodes.has(row.craft))) : data.pending;
    await exportPortfolio(sectors, activePeriod.inicio, activePeriod.fim, "periodo", rows,
      `ots-${kind}-${activePeriod.inicio}-a-${activePeriod.fim}.xlsx`);
  }
  const confirmPeriod = useCallback(async () => {
    if (!periodoValido(inicio, fim) || !sectors.length || periodUpdating) return;
    const requestedPeriod = { inicio, fim };
    setPeriodUpdating(true);
    setError("");
    setMessage("");
    try {
      const refreshedOrders = await listarOrdensTrabalho(sectors, ["PREPARED", "WSCH", "WFSCH"], ["E", "I", "S"]);
      setOrders(refreshedOrders);
      setConfirmedPeriod(requestedPeriod);
      try {
        window.sessionStorage.setItem(SELECTION_PERIOD_KEY, JSON.stringify({ setores: sectors, ...requestedPeriod }));
        const storedDraft = readResourceSelectionDraft();
        if (storedDraft && storedDraft.setores.length === sectors.length
          && storedDraft.setores.every((sector) => sectors.includes(sector))) {
          window.sessionStorage.setItem(RESOURCE_SELECTION_DRAFT_KEY, JSON.stringify({
            ...storedDraft, ...requestedPeriod,
          }));
        }
      } catch { /* O período continua válido nesta sessão mesmo sem sessionStorage. */ }
      setMessage("Período confirmado. A quantidade de OTs foi atualizada para a carteira local.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao atualizar as OTs do período.");
    } finally { setPeriodUpdating(false); }
  }, [fim, inicio, periodUpdating, sectors]);
  useEffect(() => {
    if (!periodoValido(inicio, fim) || !sectors.length) {
      periodAttempt.current = "";
      return;
    }
    if (!router.isReady || loading || periodUpdating) return;
    if (confirmedPeriod?.inicio === inicio && confirmedPeriod.fim === fim) {
      periodAttempt.current = "";
      return;
    }
    const requestKey = `${scope}:${inicio}:${fim}:${attempt}`;
    if (periodAttempt.current === requestKey) return;
    periodAttempt.current = requestKey;
    void confirmPeriod();
  }, [attempt, confirmPeriod, confirmedPeriod, fim, inicio, loading, periodUpdating, router.isReady, scope, sectors.length]);
  async function saveManualTeam() {
    const manualLabor = manualTeamLabor ?? labor;
    if (!manualTeamName.trim() || !manualTeamPlanner.trim() || !manualTeamMembers.length || !manualLabor) return;
    const people = new Map(manualLabor.profissionais.map((person) => [`${person.orgid}:${person.matricula}`, person]));
    const executantes = manualTeamMembers.map((key) => {
      const person = people.get(key);
      if (!person) throw new Error("Usuário do BMA não encontrado no efetivo atual.");
      const principal = person.especialidades.find((craft) => craft.principal) ?? person.especialidades[0];
      if (!principal?.codigo) throw new Error(`A matrícula ${person.matricula} não possui função cadastrada no BMA.`);
      return {
        orgid: person.orgid,
        matricula: person.matricula,
        funcao: principal.codigo,
        jornada: "adm" as const,
        equipe: null,
        ajustes_datas: {},
        inicio_ciclo: null,
        ajuste_horas: 0,
        ausencias: [],
        capacidade: "escala" as const,
        dias_disponiveis: null,
      };
    });
    const plan: PlanejamentoEquipe = { setores: sectors, inicio, fim, planejador: manualTeamPlanner, executantes, permitir_qualquer_usuario_bma: true };
    const saved = await salvarEquipeNomeada(manualTeamName.trim(), plan);
    setSavedTeams((current) => [...current.filter((team) => team.nome !== saved.nome), saved]
      .sort((left, right) => left.nome.localeCompare(right.nome, "pt-BR")));
    setSavedTeam(plan);
    setSavedTeamName(saved.nome);
    setManualTeamOpen(false);
    setMessage(`Equipe “${saved.nome}” criada com ${executantes.length} usuário(s) do BMA.`);
  }

  async function applySavedTeam(team: EquipeSalva) {
    if (!periodApplied || applyingSavedTeam) return false;
    setApplyingSavedTeam(true);
    setError("");
    setMessage("");
    try {
      const plan: PlanejamentoEquipe = {
        ...team.planejamento,
        setores: sectors,
        inicio,
        fim,
        executantes: reutilizarEquipe(team.planejamento, inicio, fim, calendar)
          .map((member) => {
            const configured = configurarDiasDisponiveis(member, inicio, fim, calendar);
            return { ...configured, jornada: configured.jornada || "adm" };
          }),
      };
      if (planId) await persistExistingPlanTeam(plan);
      await salvarEquipe(plan);
      setSavedTeam(plan);
      setSavedTeamName(team.nome);
      setMessage(`Equipe confirmada com sucesso: “${team.nome}”.`);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao aplicar a equipe salva.");
      return false;
    } finally { setApplyingSavedTeam(false); }
  }
  async function deleteSavedTeam(team: EquipeSalva) {
    if (!window.confirm(`Excluir a equipe salva “${team.nome}”?`)) return;
    setDeletingSavedTeamName(team.nome);
    setSavedTeamsError("");
    try {
      await excluirEquipeNomeada(sectors, team.nome);
      setSavedTeams((current) => current.filter((saved) => saved.nome !== team.nome));
      if (savedTeamName === team.nome) setSavedTeamName("");
      setMessage(`Equipe “${team.nome}” removida da lista de equipes salvas.`);
    } catch (reason) {
      setSavedTeamsError(reason instanceof Error ? reason.message : "Falha ao excluir a equipe salva.");
    } finally { setDeletingSavedTeamName(""); }
  }
  async function collectPreparation(ordersToPrepare: OrdemTrabalho[] = preparationQueue) {
    if (!periodApplied || !ordersToPrepare.length || collectionStarting || creatingPlan) return;
    const firstOrder = ordersToPrepare[0];
    setCollectionStarting(true);
    setCollectionError("");
    setCollectionReady(false);
    setResourceWorkflowStep("specialties");
    setCollectionMonitorId(null);
    setCollectionMonitor(null);
    try {
      const { monitor_id } = await startBmaPreparationCollection(
        ordersToPrepare.map(({ siteid, wonum }) => ({ siteid, wonum })),
      );
      setCollectionMonitorId(monitor_id);
      setCollectionDialogOpen(true);
      setCollectionMonitor({
        monitor_id,
        status: "starting",
        mode: "preparation_collection",
        inspection_only: true,
        message: `Abrindo o BMA em janela oculta para coletar especialidades de ${ordersToPrepare.length} OT(s).`,
        fields: [],
        queue_total: ordersToPrepare.length,
        current_order_index: 1,
        current_wonum: firstOrder.wonum,
        selected_wonums: ordersToPrepare.map((order) => order.wonum),
      });
    } catch (reason) {
      setCollectionError(reason instanceof Error ? reason.message : "Falha ao iniciar a coleta da Preparação.");
    } finally { setCollectionStarting(false); }
  }

  async function verifySelectedBmaPlanning(orderSource: OrdemTrabalho[] = orders) {
    setResourceWorkflowStep("planning");
    setResourceSendPending(true);
    const selectedKeys = mode === "resources" && resourceDraft?.orderKeys.length
      ? resourceDraft.orderKeys : selectedOrderKeys;
    const selected = new Set(selectedKeys);
    const ordersToCheck = orderSource.filter((order) => selected.has(orderKey(order)));
    if (ordersToCheck.length !== selected.size) {
      setCollectionError("A carteira mudou durante a verificação. Atualize os dados e revise as OTs selecionadas.");
      return;
    }
    setCollectionReady(false);
    setCollectionError("");
    setCollectionDialogOpen(true);
    setCollectionMonitorId(null);
    setCollectionMonitor(null);
    if (mode === "resources" && resourceDraft) {
      const currentDraft = { ...resourceDraft, planningMonitorId: null };
      setResourceDraft(currentDraft);
      try { window.sessionStorage.setItem(RESOURCE_SELECTION_DRAFT_KEY, JSON.stringify(currentDraft)); }
      catch { setCollectionError("Não foi possível atualizar o rascunho da seleção."); return; }
    }
    try {
      const { monitor_id, total } = await startBmaSelectedPlanningCheck(
        sectors, ordersToCheck.map(({ siteid, wonum }) => ({ siteid, wonum })),
      );
      setCollectionMonitorId(monitor_id);
      setCollectionMonitor({
        monitor_id, status: "starting", mode: "planning_check", inspection_only: true,
        message: `Verificando data planejada e mão de obra de ${total} OT(s) selecionada(s) no BMA.`,
        fields: [], queue_total: total, processadas: 0,
        selected_wonums: ordersToCheck.map((order) => order.wonum), planned_wonums: [],
      });
    } catch (reason) {
      setCollectionError(reason instanceof Error ? reason.message : "Falha ao iniciar a verificação de planejamento no BMA.");
    }
  }

  async function cancelPreparationCollection() {
    if (!collectionMonitorId) return;
    try {
      setCollectionMonitor(await stopBmaPageMonitor(collectionMonitorId));
      setResourceSendPending(false);
      setCollectionReady(false);
    } catch (reason) {
      setCollectionError(reason instanceof Error ? reason.message : "Falha ao cancelar a coleta.");
    }
  }

  function navigateToResourceSetup(planningMonitorId: string | null = collectionMonitor?.mode === "planning_check" ? collectionMonitorId : null) {
    if (!periodApplied || !selectedOrderKeys.length) return;
    const draft: ResourceSelectionDraft = {
      setores: sectors, inicio, fim, orderKeys: selectedOrderKeys, preparadorId, planejador: plannerIdentity,
      planningMonitorId,
    };
    try {
      window.sessionStorage.setItem(RESOURCE_SELECTION_DRAFT_KEY, JSON.stringify(draft));
      setResourceDraft(draft);
      setCollectionDialogOpen(false);
      setResourceSendPending(false);
      setCollectionReady(false);
      void router.push({ pathname: "/planejamento", query: { etapa: "3", setor: sectors } });
    } catch (reason) {
      setCollectionError(reason instanceof Error ? reason.message : "Não foi possível manter a seleção para Recursos.");
    }
  }

  function openPlannerDialog() {
    setPlannerDialogError("");
    setPlannerSelection(plannerOptions.some((option) => option.identity === savedTeam?.planejador)
      ? savedTeam?.planejador ?? "" : "");
    setPlannerDialogOpen(true);
  }

  function confirmPlannerSelection() {
    if (!plannerSelection) {
      setPlannerDialogError("Selecione o planejador para continuar.");
      return;
    }
    setPlannerIdentity(plannerSelection);
    setPlannerDialogOpen(false);
    void sendSelectedToResources(plannerSelection);
  }

  async function sendSelectedToResources(planejador: string) {
    if (!periodApplied || !selectedOrderKeys.length || loading || collectionStarting || creatingPlan) return;
    setPlannerIdentity(planejador);
    const selected = new Set(selectedOrderKeys);
    const ordersSelected = orders.filter((order) => selected.has(orderKey(order)));
    if (ordersSelected.length !== selected.size || ordersSelected.some((order) => !isSelectionStatusAllowed(order))) {
      setError("A carteira mudou desde a seleção. Atualize os dados e revise as OTs marcadas.");
      return;
    }
    const pendingSelected = selectedPreparationOrders(ordersSelected);
    setError("");
    setCollectionError("");
    planningCheckStartedFor.current = null;
    if (!pendingSelected.length) {
      setCollectionMonitorId(null);
      setCollectionMonitor(null);
      setCollectionReady(false);
      navigateToResourceSetup(null);
      return;
    }
    setResourceSendPending(true);
    setCollectionDialogOpen(true);
    setCollectionReady(false);
    setResourceWorkflowStep("specialties");
    await collectPreparation(pendingSelected);
  }

  async function continueToAllocation() {
    const stageReady = mode === "resources" ? canContinueResources : canPlan;
    if (!stageReady || creatingPlan) return;
    setCreatingPlan(true);
    setError("");
    try {
      let plan: WorkPlan;
      const teamForPlan = savedTeam && resourceDraft?.planejador
        ? { ...savedTeam, planejador: resourceDraft.planejador } : savedTeam;
      if (mode === "resources" && resourceDraft?.planningMonitorId) {
        if (teamForPlan) await salvarEquipe(teamForPlan);
        plan = await createReverseWorkPlan(sectors, inicio, fim);
        if (teamForPlan && JSON.stringify(plan.equipe) !== JSON.stringify(teamForPlan)) {
          plan = await updateWorkPlanTeam(plan.id, plan.revisao, teamForPlan);
        }
      } else if (planId && existingPlan) {
        plan = existingPlan;
        if (teamForPlan && JSON.stringify(plan.equipe) !== JSON.stringify(teamForPlan)) {
          await persistExistingPlanTeam(teamForPlan);
          plan = await getWorkPlan(plan.id);
        }
      } else {
        if (mode === "resources" && teamForPlan) await salvarEquipe(teamForPlan);
        plan = await createWorkPlan(sectors);
        if (teamForPlan && JSON.stringify(plan.equipe) !== JSON.stringify(teamForPlan)) {
          plan = await updateWorkPlanTeam(plan.id, plan.revisao, teamForPlan);
        }
      }
      if (mode === "resources") {
        if (!resourceDraft?.orderKeys.length) throw new Error("A seleção expirou. Volte ao passo 2 e escolha as OTs novamente.");
        if (!resourceDraft.planningMonitorId) {
          const existingOrderKeys = new Set(plan.ordens.map(orderKey));
          const ordersToAdd = resourceDraft.orderKeys.filter((key) => !existingOrderKeys.has(key));
          if (ordersToAdd.length) plan = await addSelectedOrdersToPlan(plan.id, plan.revisao, ordersToAdd);
        }
        const selected = new Set(resourceDraft.orderKeys);
        const requisitos = Object.fromEntries(Object.entries(plan.requisitos).map(([key, requirement]) => [key, {
          ...requirement,
          selecionada: selected.has(key),
          na_nuvem: !selected.has(key),
        }]));
        plan = await saveWorkPlan(plan.id, {
          revisao: plan.revisao,
          requisitos,
          blocos: plan.blocos,
          indisponibilidades: plan.indisponibilidades,
          preparador_id: preparadorId,
          posicionamentos: plan.posicionamentos ?? [],
          horas_extras: plan.horas_extras ?? [],
          motivo: "Seleção inicial de OTs para Recursos",
          confirmar: false,
          atualizar_especialidades: false,
        });
        if (resourceDraft.planningMonitorId) {
          const imported = await applyBmaPlanningImport(plan.id, resourceDraft.planningMonitorId);
          plan = await getWorkPlan(plan.id);
          setMessage(imported.message);
        }
        window.sessionStorage.removeItem(RESOURCE_SELECTION_DRAFT_KEY);
      }
      if (onPlanCreated) onPlanCreated(plan.id);
      else await router.push({ pathname: "/planejamento", query: { etapa: "3", setor: sectors, plano: plan.id } });
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : "Falha ao criar o planejamento.";
      if (mode === "resources" && resourceDraft?.planningMonitorId
        && detail.includes("A coleta do BMA não foi encontrada")) {
        setError("");
        setMessage("A verificação do BMA expirou. Reiniciando a leitura das OTs selecionadas.");
        await verifySelectedBmaPlanning(orders);
      } else {
        setError(detail);
      }
    } finally {
      setCreatingPlan(false);
    }
  }

  return (
    <>
      <Head><title>{mode === "selection" ? "Seleção de OTs" : "Planejamento de Recursos"} | Planning & Scheduling Michelin</title></Head>
      <main className={`pcm-workspace mx-auto min-h-screen px-4 py-4 sm:px-6 lg:px-7 ${tv ? "pcm-tv max-w-[2560px]" : "max-w-[1800px]"}`}>
        <PlanningWorkflowSteps active={mode === "selection" ? 2 : 3} selectedSectors={sectors}
          selectionCompleted={mode === "resources" && (resourceDraft?.orderKeys.length ?? 0) > 0} />
        <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            {mode === "selection" ? <>
              <p className="text-[10px] font-semibold uppercase text-primary">Etapa 02 · Seleção de ordens de trabalho</p>
              <h1 className="mt-1 text-xl font-bold leading-tight text-foreground">Selecione as ordens do período</h1>
              <p className="mt-1 text-xs text-muted-foreground">Selecione as ordens que serão incluídas no planejamento.</p>
            </> : <>
              <h1 className="text-xl font-bold leading-tight text-foreground">Etapa 03 · Planejamento de Recursos</h1>
              <p className="mt-1 text-xs text-muted-foreground">Defina a equipe disponível para executar as OTs selecionadas.</p>
            </>}
          </div>
          {mode === "resources" && <p className="hidden max-w-[190px] border-r-2 border-primary pr-3 text-right text-[11px] leading-4 text-muted-foreground xl:block">“Pessoas certas, no momento certo, para a manutenção não parar.”</p>}
          {mode === "resources" && <button type="button" onClick={() => void router.push({ pathname: "/planejamento", query: { etapa: "2", setor: sectors } })}
            className="inline-flex min-h-9 items-center gap-2 rounded border border-border px-3 text-xs font-semibold text-primary hover:bg-primary/5"><ArrowLeft size={15} />Voltar à seleção</button>}
        </header>
        {mode === "selection" && <PcmPlanningControls view="selection" sectors={sectors} inicio={inicio} fim={fim} calendario={calendar}
            setInicio={(value) => { periodAttempt.current = ""; setInicio(value); setSavedTeamName(""); setMessage(""); }} setFim={(value) => { periodAttempt.current = ""; setFim(value); setSavedTeamName(""); setMessage(""); }}
          canPlan={canPlan} canDefineTeam={canDefineTeam} teamLoading={loading} teamError={teamError}
            savedTeam={savedTeam} onTeam={() => { setTeamToEdit(null); setTeamOpen(true); }}
            savedTeamName={savedTeamName} onClearSavedTeam={() => setSavedTeamName("")}
            savedTeams={savedTeams} savedTeamsError={savedTeamsError} applyingSavedTeam={applyingSavedTeam}
            onApplySavedTeam={applySavedTeam} onEditSavedTeam={(team) => { setTeamToEdit(team); setTeamOpen(true); }}
            onDeleteSavedTeam={(team) => { void deleteSavedTeam(team); }} deletingSavedTeamName={deletingSavedTeamName}
            preparationQueueCount={preparationQueue.length} databaseOrderCount={orders.length}
            lastOrdersUpdated={latestSync || null} onProceedToAllocation={continueToAllocation}
            collectionMonitor={collectionMonitor}
            collectionStarting={collectionStarting || creatingPlan} collectionError={collectionError}
            onCollectPreparation={collectPreparation} onCancelPreparation={cancelPreparationCollection}
            periodApplied={periodApplied} periodUpdating={periodUpdating}
            orderCount={data.pending.length} />}
        {(error || teamError || capacityError) && <div role="alert" className="mb-3 rounded border border-danger/20 bg-danger/5 p-3 text-xs text-danger">
          {[error, teamError, capacityError].filter(Boolean).map((text) => <p key={text}>{text}</p>)}
          <button type="button" onClick={() => setAttempt((current) => current + 1)} className="mt-3 underline">Tentar carregar novamente</button>
        </div>}
        {inicio && fim && !periodoValido(inicio, fim) && <p role="alert" className="mb-3 text-xs text-warning">O fim do planejamento deve ser igual ou posterior ao início.</p>}
        {periodApplied && savedTeam && (savedTeam.inicio !== inicio || savedTeam.fim !== fim) && <p className="mb-3 text-xs text-warning">Período alterado. Revise e salve a mão de obra para liberar o planejamento.</p>}
        {samePeriod && !loading && !data.validTeam && !capacityError && <p role="alert" className="mb-3 text-xs text-warning">Há pendências na equipe salva. Revise o cadastro, as funções e os dias disponíveis para liberar o planejamento.</p>}
        {message && <p role="status" className="mb-3 text-xs text-success">{message}</p>}
        {loading && <p role="status" className="mb-3 flex items-center gap-2 text-xs text-primary"><LoaderCircle size={15} className="animate-spin" /> Carregando carteira, equipe e capacidade.</p>}
        {mode === "selection" && <>
          <PcmOrderSelection orders={data.sectorPending} availableOrderCount={data.pending.length} period={activePeriod} periodApplied={periodApplied}
            selectedOrderKeys={selectedOrderKeys} onSelectionChange={setSelectedOrderKeys}
            availableHours={data.availableHours} specialtyPending={selectedSpecialtyPending}
            sending={resourceSendPending || collectionStarting || creatingPlan} onSendToResources={openPlannerDialog}
            onExportAllOrders={() => void exportIndicatorOrders("backlog")} />
        </>}
        {mode === "resources" && !resourceDraft && !existingPlan && <p role="alert" className="rounded border border-warning/25 bg-warning/5 p-3 text-xs text-warning">A seleção da etapa 2 não foi encontrada. Volte à seleção de OTs para encaminhá-las novamente.</p>}
        {creatingPlan && <p role="status" className="mt-3 flex items-center gap-2 text-xs text-primary"><LoaderCircle size={15} className="animate-spin" /> Abrindo Planejamento de Recursos...</p>}
        {mode === "resources" && <LaborPlanningModal inline inicio={inicio} fim={fim} setores={sectors}
          selectedOrderCount={resourceDraft?.orderKeys.length ?? selectedOrderKeys.length} requiredHours={selectedRequiredHours}
          savedTeams={savedTeams}
          periodOrderCount={data.pending.length} allocatedHoursByMember={allocatedHoursByMember}
          onViewOrders={() => void router.push({ pathname: "/planejamento", query: { etapa: "2", setor: sectors } })}
          onExportReport={() => void exportIndicatorOrders("backlog")}
          specialtyPending={selectedSpecialtyPending} canContinue={canContinueResources}
          onContinue={() => void continueToAllocation()} saved={teamToEdit?.planejamento ?? savedTeam}
          preparadorId={preparadorId}
          savedTeamName={teamToEdit?.nome ?? savedTeamName} savedTeamNames={savedTeams.map((team) => team.nome)}
          persistTeam={planId ? persistExistingPlanTeam : undefined}
          onLaborUpdate={(result) => { setLabor(result); setCapacityError(""); }}
          onClose={() => { setTeamOpen(false); setTeamToEdit(null); }} onSave={(plan, name, nextPreparadorId) => {
            setSavedTeam(plan); setSavedTeamName(name ?? ""); setTeamOpen(false); setTeamToEdit(null);
            const nextDraft = { ...(resourceDraft ?? { setores: sectors, inicio, fim, orderKeys: selectedOrderKeys }), preparadorId: nextPreparadorId ?? null };
            setPreparadorId(nextPreparadorId ?? null);
            setResourceDraft(nextDraft);
            try { window.sessionStorage.setItem(RESOURCE_SELECTION_DRAFT_KEY, JSON.stringify(nextDraft)); } catch { setError("Não foi possível salvar o Preparador neste navegador."); }
            setMessage(`${name ? `Equipe “${name}” atualizada` : "Equipe aplicada"}: ${plan.executantes.length} executante(s). Capacidade recalculada para o período.`);
            void listarEquipesSalvas(sectors).then(setSavedTeams).catch((reason: unknown) => {
              setSavedTeamsError(reason instanceof Error ? reason.message : "Falha ao atualizar a lista de equipes salvas.");
            });
          }} />}
        {mode === "resources" && teamOpen && <LaborPlanningModal inicio={inicio} fim={fim} setores={sectors}
          saved={teamToEdit?.planejamento ?? savedTeam} preparadorId={preparadorId}
          savedTeamName={teamToEdit?.nome ?? savedTeamName} savedTeamNames={savedTeams.map((team) => team.nome)}
          persistTeam={planId ? persistExistingPlanTeam : undefined}
          onLaborUpdate={(result) => { setLabor(result); setCapacityError(""); }}
          onClose={() => { setTeamOpen(false); setTeamToEdit(null); }} onSave={(plan, name, nextPreparadorId) => {
            setSavedTeam(plan); setSavedTeamName(name ?? ""); setTeamOpen(false); setTeamToEdit(null);
            const nextDraft = { ...(resourceDraft ?? { setores: sectors, inicio, fim, orderKeys: selectedOrderKeys }), preparadorId: nextPreparadorId ?? null };
            setPreparadorId(nextPreparadorId ?? null); setResourceDraft(nextDraft);
            try { window.sessionStorage.setItem(RESOURCE_SELECTION_DRAFT_KEY, JSON.stringify(nextDraft)); } catch { setError("Não foi possível salvar o Preparador neste navegador."); }
            void listarEquipesSalvas(sectors).then(setSavedTeams).catch((reason: unknown) => setSavedTeamsError(reason instanceof Error ? reason.message : "Falha ao atualizar a lista de equipes salvas."));
          }} />}
        {manualTeamOpen && <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setManualTeamOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="manual-team-title" className="max-h-[92dvh] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
            <h2 id="manual-team-title" className="text-lg font-semibold">Criar equipe MAT do BMA</h2>
            <p className="mt-1 text-sm text-muted-foreground">Selecione usuários do efetivo BMA e dê um nome à equipe.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">Nome da equipe
                <input autoFocus required maxLength={80} value={manualTeamName} onChange={(event) => setManualTeamName(event.target.value)} placeholder="Ex.: Equipe MAT" className="mt-1 h-10 w-full rounded border border-input bg-surface px-3 text-sm" />
              </label>
              <label className="block text-sm">Planejador
                <select required value={manualTeamPlanner} onChange={(event) => setManualTeamPlanner(event.target.value)} className="mt-1 h-10 w-full rounded border border-input bg-surface px-3 text-sm">
                  <option value="">Selecione o planejador</option>
                  {(manualTeamLabor?.profissionais ?? labor?.profissionais ?? []).filter((person) => String(person.matricula ?? "").trim() && String(person.nome ?? "").trim()).map((person) => <option key={`${person.orgid}:${person.matricula}`} value={formatPlannerIdentity(person)}>{person.nome} · {person.matricula}</option>)}
                </select>
              </label>
            </div>
            <label className="mt-3 flex h-10 items-center gap-2 rounded border border-input bg-surface px-3 text-muted-foreground">
              <Search size={15} /><span className="sr-only">Buscar usuário do BMA</span>
              <input value={manualTeamSearch} onChange={(event) => setManualTeamSearch(event.target.value)} placeholder="Nome, matrícula ou função" className="w-full bg-transparent text-sm text-foreground outline-none" />
            </label>
            <div className="mt-3 max-h-72 overflow-y-auto rounded border border-border">
              {(manualTeamLabor?.profissionais ?? labor?.profissionais ?? []).filter((person) => {
                const query = `${person.nome} ${person.matricula} ${person.especialidades.map((craft) => craft.descricao ?? craft.codigo).join(" ")}`.toLocaleLowerCase("pt-BR");
                return !manualTeamSearch.trim() || query.includes(manualTeamSearch.trim().toLocaleLowerCase("pt-BR"));
              }).map((person) => {
                const key = `${person.orgid}:${person.matricula}`;
                const principal = person.especialidades.find((craft) => craft.principal) ?? person.especialidades[0];
                return <label key={key} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-muted/60">
                  <input type="checkbox" checked={manualTeamMembers.includes(key)} onChange={(event) => setManualTeamMembers((current) => event.target.checked ? [...current, key] : current.filter((item) => item !== key))} />
                  <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{person.nome}</strong><span className="block text-xs text-muted-foreground">{person.matricula} · {principal?.descricao ?? principal?.codigo ?? "Função não cadastrada"}</span></span>
                </label>;
              })}
            </div>
            {manualTeamMembers.length > 0 && <p className="mt-3 text-xs font-semibold text-primary">{manualTeamMembers.length} usuário(s) selecionado(s)</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setManualTeamOpen(false)} className="pcm-small-button">Cancelar</button>
              <button type="button" disabled={!manualTeamName.trim() || !manualTeamPlanner.trim() || !manualTeamMembers.length} onClick={() => void saveManualTeam().catch((reason) => setSavedTeamsError(reason instanceof Error ? reason.message : "Falha ao criar a equipe."))} className="pcm-primary-button">Salvar Equipe MAT</button>
            </div>
          </section>
        </div>}
        {plannerDialogOpen && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="planner-selection-title">
          <section className="w-full max-w-md rounded-md border border-border bg-surface-elevated p-5 text-foreground shadow-xl sm:p-6">
            <p className="text-[10px] font-semibold uppercase text-primary">Etapa 02 · Seleção de OTs</p>
            <h2 id="planner-selection-title" className="mt-1 text-lg font-semibold">Selecione o planejador</h2>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{selectedOrderKeys.length} OT(s) serão verificadas antes de seguir para Recursos.</p>
            <label className="mt-4 block text-xs font-medium text-foreground" htmlFor="selected-planner">Planejador</label>
            <select id="selected-planner" aria-label="Planejador" value={plannerSelection}
              onChange={(event) => { setPlannerSelection(event.target.value); setPlannerDialogError(""); }}
              className="mt-1 h-10 w-full rounded border border-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15">
              <option value="">Selecione um funcionário</option>
              {plannerOptions.map((option) => <option key={option.identity} value={option.identity}>{option.label}</option>)}
            </select>
            {plannerDialogError && <p role="alert" className="mt-2 text-xs text-danger">{plannerDialogError}</p>}
            {!plannerOptions.length && <p role="alert" className="mt-2 text-xs text-warning">A lista de funcionários ainda não está disponível.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPlannerDialogOpen(false)} className="pcm-small-button min-h-10">Cancelar</button>
              <button type="button" disabled={!plannerSelection} onClick={confirmPlannerSelection} className="pcm-primary-button min-h-10">OK</button>
            </div>
          </section>
        </div>}
        {collectionDialogOpen && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="specialty-collection-title">
          <section className="flex max-h-[92dvh] w-full max-w-[760px] flex-col overflow-y-auto rounded-md border border-border bg-surface-elevated p-5 text-foreground shadow-xl sm:p-7">
            <div className="flex flex-col items-center text-center">
              <BrandSignature height={117} />
              <p className="mt-3 text-[10px] font-semibold uppercase text-primary">Etapa 02 · Verificação de OTs selecionadas</p>
              <h2 id="specialty-collection-title" className="mt-1 text-lg font-semibold">{collectionReady ? "Verificação concluída" : resourceWorkflowStep === "planning" ? "Verificando planejamento no BMA..." : "Atualizando especialidades..."}</h2>
              <span className={`mt-2 rounded-full px-2.5 py-1 text-[11px] font-medium ${collectionReady ? "bg-success/10 text-success" : collectionMonitor?.status === "failed" ? "bg-danger/10 text-danger" : "bg-primary/10 text-primary"}`}>
                {collectionReady ? "Concluída" : collectionMonitor?.status === "failed" ? "Falhou" : "Em andamento"}
              </span>
            </div>
            <p className="mt-5 text-center text-xs leading-5 text-muted-foreground" role="status" aria-live="polite">{collectionMonitor?.message || collectionError || (resourceWorkflowStep === "planning" ? "Consultando data planejada e atribuições das OTs no BMA..." : "Conferindo especialidades das OTs selecionadas...")}</p>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={resourceWorkflowStep === "planning" ? "Progresso da verificação de planejamento" : "Progresso da coleta de especialidades"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={collectionMonitor?.progress ?? 0}>
              <div className={`h-full rounded-full transition-[width] duration-500 ${collectionMonitor?.status === "failed" ? "bg-danger" : collectionReady ? "bg-success" : "bg-primary"}`} style={{ width: `${collectionReady ? 100 : collectionMonitor?.progress ?? 3}%` }} />
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4 text-center sm:grid-cols-5">
              <div><dt className="text-[10px] text-muted-foreground">OTs selecionadas</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{selectedOrderKeys.length}</dd></div>
              <div><dt className="text-[10px] text-muted-foreground">Na fila</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{collectionMonitor?.queue_total ?? (resourceWorkflowStep === "planning" ? selectedOrderKeys.length : selectedSpecialtyPending)}</dd></div>
              <div><dt className="text-[10px] text-muted-foreground">Processadas</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{resourceWorkflowStep === "planning" ? collectionMonitor?.processadas ?? 0 : collectionMonitor?.collected_count ?? 0}</dd></div>
              <div><dt className="text-[10px] text-muted-foreground">Já planejadas</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{resourceWorkflowStep === "planning" ? collectionMonitor?.planned_wonums?.length ?? 0 : collectionMonitor?.rows_found ?? 0}</dd></div>
              <div><dt className="text-[10px] text-muted-foreground">Com falha</dt><dd className={`mt-1 text-sm font-semibold tabular-nums ${(resourceWorkflowStep === "planning" ? collectionMonitor?.com_erro ?? 0 : collectionMonitor?.failed_count ?? 0) ? "text-danger" : "text-foreground"}`}>{resourceWorkflowStep === "planning" ? collectionMonitor?.com_erro ?? 0 : collectionMonitor?.failed_count ?? 0}</dd></div>
            </dl>
            {!!collectionMonitor?.failed_wonums?.length && <details className="mt-3 text-xs text-warning"><summary className="cursor-pointer">Ver OTs com falha</summary><ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">{collectionMonitor.failed_wonums.map((failure) => <li key={failure.wonum}>{failure.wonum}: {failure.message}</li>)}</ul></details>}
            {!!collectionMonitor?.resultados?.filter((result) => result.situacao_consulta === "erro").length && <details className="mt-3 text-xs text-warning"><summary>Ver OTs sem leitura no BMA</summary><ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">{collectionMonitor.resultados.filter((result) => result.situacao_consulta === "erro").map((result) => <li key={result.numero_ot}>{result.numero_ot}: {result.erro || "Falha na leitura."}</li>)}</ul></details>}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {collectionMonitor && ["starting", "monitoring", "stopping"].includes(collectionMonitor.status) && <button type="button" onClick={() => void cancelPreparationCollection()} className="pcm-small-button min-h-10"><span>Cancelar verificação</span></button>}
              {collectionReady && <button type="button" onClick={() => navigateToResourceSetup()} className="pcm-primary-button min-h-10">Prosseguir para Recursos <ChevronRight size={15} /></button>}
              {mode === "resources" && collectionMonitor && ["completed", "failed", "stopped"].includes(collectionMonitor.status) && <button type="button" onClick={() => setCollectionDialogOpen(false)} className="pcm-small-button min-h-10">Fechar</button>}
              {mode === "selection" && collectionMonitor && ["completed", "failed", "stopped"].includes(collectionMonitor.status) && !collectionReady && <button type="button" onClick={() => setCollectionDialogOpen(false)} className="pcm-small-button min-h-10">Fechar</button>}
              {!collectionReady && !collectionStarting && (collectionError || (collectionMonitor && ["completed", "failed", "stopped"].includes(collectionMonitor.status))) && <button type="button" onClick={() => resourceWorkflowStep === "planning" ? void verifySelectedBmaPlanning() : void collectPreparation(selectedSpecialtyOrders)} className="pcm-primary-button min-h-10">Tentar novamente</button>}
            </div>
          </section>
        </div>}
      </main>
    </>
  );
}
