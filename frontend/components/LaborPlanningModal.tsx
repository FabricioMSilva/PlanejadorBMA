import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CheckCircle2, ChevronDown, ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight, Clock3, Download, Info, ListChecks, MoreVertical, Pencil, Save, Search, Sigma, Star, Trash2, UserPlus, UsersRound, X } from "lucide-react";
import { excluirEquipeNomeada, listarMaoDeObra, obterCalendarioTurnos, obterConferenciaNf, obterEquipePadrao, salvarEquipe, salvarEquipeNomeada, salvarVinculoNf, type CalendarioTurnos, type ConferenciaNf, type EquipeSalva, type MaoDeObra, type PlanejamentoEquipe } from "@/services/api";
import {
  chaveExecutante, configuracaoInicial, configurarDiasDisponiveis, diasRegulares, formatPlannerIdentity, horasExecutante, resolvePlannerIdentity, escalaPeriodo, uniquePendingSharePointEmployees,
  type ConfiguracaoExecutante, type Profissional,
} from "@/utils/laborPlanning";
import { normalize } from "@/utils/orderFilters";
import { daysBetween } from "@/utils/pcmDashboard";
import LaborAvailability from "@/components/LaborAvailability";
import LaborPlanningTools from "@/components/LaborPlanningTools";
import { NfAssetLinkDialog } from "@/components/NfAssetConference";
import WorkflowNavigationButton from "@/components/WorkflowNavigationButton";
import { reutilizarEquipe } from "@/utils/laborPlanning";

type Props = {
  inicio: string;
  fim: string;
  setores: string[];
  inline?: boolean;
  selectedOrderCount?: number;
  periodOrderCount?: number;
  allocatedHoursByMember?: Map<string, number>;
  onViewOrders?: () => void;
  onExportReport?: () => void;
  requiredHours?: number;
  specialtyPending?: number;
  canContinue?: boolean;
  onContinue?: () => void;
  saved: PlanejamentoEquipe | null;
  savedTeamName?: string;
  savedTeamNames: string[];
  savedTeams?: EquipeSalva[];
  preparadorId?: string | null;
  onClose: () => void;
  onSave: (plan: PlanejamentoEquipe, savedTeamName?: string, preparadorId?: string | null) => void;
  onLaborUpdate: (data: MaoDeObra) => void;
  persistTeam?: (plan: PlanejamentoEquipe) => Promise<void>;
};
const inputClass = "rounded-md border border-input bg-surface-sunken px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const buttonClass = "pcm-small-button";
const TEAM_PAGE_SIZE = 8;
const INLINE_PAGE_SIZE = 6;

export default function LaborPlanningModal({ inicio, fim, setores, inline = false, selectedOrderCount = 0, periodOrderCount = 0, allocatedHoursByMember = new Map<string, number>(), onViewOrders, onExportReport, requiredHours = 0, specialtyPending = 0, canContinue = false, onContinue, saved, savedTeamName, savedTeamNames, savedTeams = [], preparadorId: initialPreparadorId, onClose, onSave, onLaborUpdate, persistTeam }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameDialog = useRef<HTMLDialogElement>(null);
  const inlineTeamInitialized = useRef(false);
  const [data, setData] = useState<MaoDeObra | null>(null);
  const [calendar, setCalendar] = useState<CalendarioTurnos | null>(null);
  const [nfConference, setNfConference] = useState<ConferenciaNf | null>(null);
  const [nfConferenceLoading, setNfConferenceLoading] = useState(false);
  const [nfLinkPendingId, setNfLinkPendingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(inline ? 3 : 1);
  const [employeePickerOpen, setEmployeePickerOpen] = useState(false);
  const [teamNameOpen, setTeamNameOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [manualTeamOpen, setManualTeamOpen] = useState(false);
  const [manualTeamName, setManualTeamName] = useState("");
  const [manualTeamPlanner, setManualTeamPlanner] = useState("");
  const [manualTeamSearch, setManualTeamSearch] = useState("");
  const [manualTeamMembers, setManualTeamMembers] = useState<string[]>([]);
  const [editingTeamName, setEditingTeamName] = useState<string>("");
  const [appliedSavedTeamName, setAppliedSavedTeamName] = useState(savedTeamName ?? "");
  const [toolsBusy, setToolsBusy] = useState(false);
  const [planejador, setPlanejador] = useState(saved?.planejador ?? "");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [checkedTotal, setCheckedTotal] = useState<string[]>([]);
  const [checkedAvailable, setCheckedAvailable] = useState<string[]>([]);
  const [available, setAvailable] = useState<ConfiguracaoExecutante[]>(saved
    ? reutilizarEquipe(saved, inicio, fim).map((member) => configurarDiasDisponiveis(member, inicio, fim)) : []);
  const [configs, setConfigs] = useState<Record<string, ConfiguracaoExecutante>>({});
  const [availabilitySearch, setAvailabilitySearch] = useState("");
  const [functionFilter, setFunctionFilter] = useState("all");
  const [journeyFilter, setJourneyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [resourceTab, setResourceTab] = useState<"all" | "pending" | "linked" | "available" | "unavailable">("all");
  const [teamPage, setTeamPage] = useState(0);
  const [expandedMembers, setExpandedMembers] = useState<Set<string>>(() => new Set());
  const [availabilityEditKey, setAvailabilityEditKey] = useState<string | null>(null);
  const [preparadorId, setPreparadorId] = useState<string | null>(initialPreparadorId ?? null);

  useEffect(() => {
    if (!inline || !expandedMembers.size) return;
    const key = [...expandedMembers].at(-1);
    if (!key) return;
    setExpandedMembers(new Set());
    setAvailabilityEditKey(key);
  }, [inline, expandedMembers]);

  useEffect(() => {
    if (!saved?.planejador) setPlanejador(localStorage.getItem("pcm-planejador") ?? "");
    if (inline) return;
    const element = dialog.current;
    element?.showModal();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { element?.close(); document.body.style.overflow = oldOverflow; };
  }, [inline]);

  useEffect(() => {
    const button = document.querySelector<HTMLButtonElement>("[data-bma-manual-team-button]");
    if (!button) return;
    const openManualTeam = () => window.dispatchEvent(new CustomEvent("bma:open-manual-team"));
    button.addEventListener("click", openManualTeam);
    return () => button.removeEventListener("click", openManualTeam);
  }, []);

  useEffect(() => {
    const element = nameDialog.current;
    if (teamNameOpen && element && !element.open) element.showModal();
    else if (!teamNameOpen && element?.open) element.close();
  }, [teamNameOpen]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.allSettled([listarMaoDeObra(setores), obterCalendarioTurnos()])
      .then(([result, calendarResult]) => {
        if (cancelled) return;
        if (result.status === "rejected") throw result.reason;
        setData(result.value);
        if (calendarResult.status === "fulfilled") {
          setCalendar(calendarResult.value);
          if (saved && (saved.inicio !== inicio || saved.fim !== fim)) {
            setAvailable(reutilizarEquipe(saved, inicio, fim, calendarResult.value)
              .map((member) => configurarDiasDisponiveis(member, inicio, fim, calendarResult.value)));
          }
        }
        else setError("Calendário de referência indisponível. A capacidade continua sendo calculada pelos dias marcados × 8 h.");
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Falha ao carregar o efetivo.");
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [attempt, setores]);

  useEffect(() => {
    if (!inline || !data || !calendar || inlineTeamInitialized.current) return;
    if (available.length > 0) {
      inlineTeamInitialized.current = true;
      return;
    }
    if (saved?.executantes.length) {
      const reused = reutilizarEquipe(saved, inicio, fim, calendar)
        .map((member) => configurarDiasDisponiveis(member, inicio, fim, calendar));
      inlineTeamInitialized.current = true;
      setAvailable(reused);
      setAppliedSavedTeamName(savedTeamName ?? "");
      setPreparadorId(initialPreparadorId ?? null);
      return;
    }
    if (savedTeams.length === 1) {
      inlineTeamInitialized.current = true;
      applySavedTeamSelection(savedTeams[0].nome);
    }
  }, [inline, data, calendar, available.length, saved, savedTeamName, savedTeams, inicio, fim, initialPreparadorId]);

  useEffect(() => {
    let cancelled = false;
    const isNf = setores.some((sector) => sector.toUpperCase() === "RES-TC-NF");
    if (!isNf) { setNfConference(null); setNfConferenceLoading(false); return; }
    setNfConferenceLoading(true);
    obterConferenciaNf(setores)
      .then((conference) => { if (!cancelled) setNfConference(conference); })
      .catch(() => { if (!cancelled) setNfConference(null); })
      .finally(() => { if (!cancelled) setNfConferenceLoading(false); });
    return () => { cancelled = true; };
  }, [attempt, setores]);

  const people = useMemo(() => new Map(
    (data?.profissionais ?? []).map((person) => [chaveExecutante(person), person]),
  ), [data]);
  const selectedKeys = new Set(available.map(chaveExecutante));
  const total = (data?.profissionais ?? []).filter((person) => !selectedKeys.has(chaveExecutante(person)));
  const visibleTotal = total.filter((person) => normalize([
    person.nome, person.matricula, person.setor,
    person.local_trabalho,
    ...person.especialidades.map((craft) => `${craft.codigo} ${craft.descricao ?? ""}`),
  ].join(" ")).includes(normalize(search)));

  function label(person: Profissional): string {
    return `${person.nome || "Nome não informado"} (${person.matricula}) — ${
      person.especialidades.map((craft) => craft.descricao || craft.codigo).join(", ") || "Função não informada"
    }`;
  }
  function transferToAvailable(keys: string[]) {
    const additions = keys.filter((key) => !selectedKeys.has(key)).flatMap((key) => {
      const person = people.get(key);
      return person ? [configs[key] ?? configurarDiasDisponiveis(configuracaoInicial(person), inicio, fim, calendar)] : [];
    });
    setAvailable((current) => [...current, ...additions]);
    setCheckedTotal([]);
    setError("");
  }
  function transferToTotal(keys: string[]) {
    setConfigs((current) => ({
      ...current,
      ...Object.fromEntries(available.filter((person) => keys.includes(chaveExecutante(person)))
        .map((person) => [chaveExecutante(person), person])),
    }));
    setAvailable((current) => current.filter((person) => !keys.includes(chaveExecutante(person))));
    setCheckedAvailable([]);
    setError("");
  }
  function update(key: string, change: Partial<ConfiguracaoExecutante>) {
    setAvailable((current) => current.map((person) =>
      chaveExecutante(person) === key ? { ...person, ...change } : person));
    setError("");
  }

  const periodDays = daysBetween(inicio, fim).length;
  const calculated = available.map((member) => {
    const person = people.get(chaveExecutante(member));
    const validCraft = person?.especialidades.some((craft) => craft.codigo === member.funcao);
    const hours = validCraft ? horasExecutante(inicio, fim, member, calendar) : null;
    const regularDays = diasRegulares(inicio, fim, member.jornada, member.equipe, calendar);
    const regularAvailableDays = regularDays.filter((day) => member.dias_disponiveis?.includes(day)).length;
    const expectedDays = regularDays.length || periodDays;
    const status = !hours ? "Pendente" : hours.horas <= 0 ? "Indisponível"
      : expectedDays > 0 && hours.dias < expectedDays ? "Parcial" : "Disponível";
    return { member, person, hours, regularDays, regularAvailableDays, status };
  });
  const functionOptions = [...new Map(calculated.flatMap(({ member, person }) => {
    const craft = person?.especialidades.find((item) => item.codigo === member.funcao);
    return member.funcao ? [[member.funcao, `${member.funcao} — ${craft?.descricao ?? "Função não informada"}`] as const] : [];
  })).entries()];
  const journeyOptions = [...new Map(available.map((member) => {
    const value = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada || "";
    const label = member.jornada === "equipe" ? `Equipe ${member.equipe}` : member.jornada === "adm" ? "Administrativo" : member.jornada || "Sem jornada";
    return [value, label] as const;
  }))];
  const visibleCalculated = calculated.filter(({ member, person }) => {
    const craft = person?.especialidades.find((item) => item.codigo === member.funcao);
    const query = normalize([person?.nome, member.matricula, member.funcao, craft?.descricao].join(" "));
    const journey = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada || "";
    return (!availabilitySearch.trim() || query.includes(normalize(availabilitySearch)))
      && (functionFilter === "all" || member.funcao === functionFilter)
        && (journeyFilter === "all" || journey === journeyFilter)
        && (statusFilter === "all" || status === statusFilter);
  });
  const expandedAll = visibleCalculated.length > 0
    && visibleCalculated.every(({ member }) => expandedMembers.has(chaveExecutante(member)));
  const teamPageCount = Math.max(1, Math.ceil(visibleCalculated.length / TEAM_PAGE_SIZE));
  const currentTeamPage = Math.min(teamPage, teamPageCount - 1);
  const pagedCalculated = visibleCalculated.slice(currentTeamPage * TEAM_PAGE_SIZE, currentTeamPage * TEAM_PAGE_SIZE + TEAM_PAGE_SIZE);
  const validCalculated = calculated.filter((row) => row.hours !== null);
  const averageDays = validCalculated.length
    ? validCalculated.reduce((sum, row) => sum + (row.hours?.dias ?? 0), 0) / validCalculated.length : null;
  const availableCount = calculated.filter((row) => row.hours !== null && row.hours.horas > 0).length;
  function toggleExpandedMember(key: string) {
    setExpandedMembers((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  function toggleExpandedAll() {
    setExpandedMembers((current) => {
      const next = new Set(current);
      for (const { member } of visibleCalculated) {
        const key = chaveExecutante(member);
        if (expandedAll) next.delete(key); else next.add(key);
      }
      return next;
    });
  }
  function choosePreparer(member: ConfiguracaoExecutante) {
    const key = chaveExecutante(member);
    if (preparadorId === key) {
      setPreparadorId(null);
      return;
    }
    if (preparadorId) {
      const currentName = people.get(preparadorId)?.nome ?? preparadorId;
      const nextName = people.get(key)?.nome ?? member.matricula;
      if (!window.confirm(`Já existe um preparador definido (${currentName}). Deseja substituí-lo por ${nextName}?`)) return;
    }
    setPreparadorId(key);
  }
  const pending = calculated.filter((row) => !row.hours);
  const isNfSector = setores.some((sector) => sector.toUpperCase() === "RES-TC-NF");
  const pendingNfRows = nfConference
    ? uniquePendingSharePointEmployees(nfConference.pendentes, nfConference.vinculados) : [];
  const linkedNfKeys = new Set((nfConference?.vinculados ?? []).map((row) => chaveExecutante({ orgid: row.orgid, matricula: row.matricula_bma })));
  const linkedEmployees = calculated.filter(({ member }) => !isNfSector || (!!nfConference && linkedNfKeys.has(chaveExecutante(member))));
  const availableEmployees = calculated.filter(({ hours }) => hours !== null && hours.horas > 0);
  const unavailableEmployees = calculated.filter(({ hours }) => hours !== null && hours.horas <= 0);
  const activePreparadorId = available.some((member) => chaveExecutante(member) === preparadorId) ? preparadorId : null;
  const preparadorName = activePreparadorId ? people.get(activePreparadorId)?.nome ?? activePreparadorId : null;
  const summary = new Map<string, { label: string; count: number; hours: number }>();
  for (const row of calculated) {
    if (!row.hours || !row.person) continue;
    const key = JSON.stringify([row.member.orgid, row.member.funcao]);
    const craft = row.person.especialidades.find((item) => item.codigo === row.member.funcao);
    const current = summary.get(key) ?? {
      label: `${row.member.funcao} — ${craft?.descricao ?? "Descrição não cadastrada"} (${row.member.orgid})`,
      count: 0, hours: 0,
    };
    current.count++;
    current.hours = Math.round((current.hours + row.hours.horas) * 100) / 100;
    summary.set(key, current);
  }
  const totalHours = [...summary.values()].reduce((sum, row) => sum + row.hours, 0);

  function currentPlan(planner = resolvePlannerIdentity(planejador, data?.profissionais ?? [])): PlanejamentoEquipe {
    return {
      setores, inicio, fim, planejador: planner,
      executantes: available.map((person) => {
        if (!person.jornada) throw new Error("Jornada não configurada.");
        return {
          ...person, jornada: person.jornada,
          ajustes_datas: Object.fromEntries(Object.entries(person.ajustes_datas ?? {})
            .filter(([day]) => day >= inicio && day <= fim)),
          ausencias: (person.ausencias ?? []).filter((day) => day >= inicio && day <= fim),
          dias_disponiveis: (person.dias_disponiveis ?? []).filter((day) => day >= inicio && day <= fim),
        };
      }),
    };
  }

  async function refreshLabor() {
    const result = await listarMaoDeObra(setores);
    setData(result);
    onLaborUpdate(result);
  }

  async function confirmNfLink(row: ConferenciaNf["pendentes"][number], person: Profissional) {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const updated = await salvarVinculoNf(setores, row.id, person.orgid, person.matricula);
      if (!updated.vinculados.some((item) => item.id === row.id
        && item.orgid === person.orgid && item.matricula_bma === person.matricula)) {
        throw new Error("O vínculo foi gravado, mas não foi aplicado ao efetivo. Atualize a conferência e tente novamente.");
      }
      setNfConference(updated);
      await refreshLabor();
      setNfLinkPendingId(null);
      setMessage(`Vínculo confirmado para ${row.nome}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao confirmar o vínculo com o BMA.");
    } finally { setSaving(false); }
  }

  function advance() {
    setError("");
    if (step === 1) {
      if (!data?.sincronizado_em) {
        setError("Atualize a mão de obra antes de continuar.");
        return;
      }
      if (data.verificacao_nf?.necessaria && !data.verificacao_nf.verificada) {
        setError("Atualize e confira os ativos do SharePoint antes de continuar.");
        return;
      }
      setStep(2);
      return;
    }
    if (!available.length) {
      setError("Selecione ao menos um executante para continuar.");
      return;
    }
    setStep(3);
  }

  async function saveManualTeam() {
    if (!data || !manualTeamName.trim() || !manualTeamPlanner.trim() || !manualTeamMembers.length || saving) return;
    const teamNameToSave = manualTeamName.trim();
    setSaving(true);
    setError("");
    try {
      const selectedPeople = data.profissionais.filter((person) => manualTeamMembers.includes(chaveExecutante(person)));
      if (!selectedPeople.length) throw new Error("Selecione ao menos um usuário do BMA.");
      const plan: PlanejamentoEquipe = {
        setores,
        inicio,
        fim,
        planejador: manualTeamPlanner,
        executantes: selectedPeople.map((person) => {
          const principal = person.especialidades.find((craft) => craft.principal) ?? person.especialidades[0];
          if (!principal?.codigo) throw new Error(`A matrícula ${person.matricula} não possui função cadastrada no BMA.`);
          return {
            orgid: person.orgid,
            matricula: person.matricula,
            funcao: principal.codigo,
            jornada: "adm",
            equipe: null,
            ajustes_datas: {},
            inicio_ciclo: null,
            ajuste_horas: 0,
            ausencias: [],
            capacidade: "escala",
            dias_disponiveis: null,
          };
        }),
      };
      if (persistTeam) await persistTeam(plan);
      await salvarEquipeNomeada(teamNameToSave, plan, !persistTeam);
      setManualTeamOpen(false);
      setManualTeamMembers([]);
      setManualTeamSearch("");
      setManualTeamName("");
      setManualTeamPlanner("");
      setPlanejador(manualTeamPlanner);
      localStorage.setItem("pcm-planejador", manualTeamPlanner);
      onSave(plan, teamNameToSave, null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao criar a equipe manual.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNamedTeam(name = teamName, updateExisting = false) {
    const nameToSave = name.trim();
    if (!nameToSave || pending.length || !planejador.trim() || toolsBusy) return;
    const alreadyExists = savedTeamNames.some((savedName) => savedName.trim().toLocaleLowerCase("pt-BR")
      === nameToSave.toLocaleLowerCase("pt-BR"));
    if (alreadyExists && !updateExisting) {
      setError("Já existe uma equipe com esse nome. Escolha outro nome ou atualize a equipe selecionada.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const canonicalPlanner = resolvePlannerIdentity(planejador, data?.profissionais ?? []);
      const plan = currentPlan(canonicalPlanner);
      if (persistTeam) {
        await persistTeam(plan);
        await salvarEquipeNomeada(nameToSave, plan, false);
      } else {
        await salvarEquipeNomeada(nameToSave, plan);
      }
      setPlanejador(canonicalPlanner);
      localStorage.setItem("pcm-planejador", canonicalPlanner);
      if (editingTeamName && editingTeamName !== nameToSave) {
        await excluirEquipeNomeada(setores, editingTeamName);
      }
      setEditingTeamName("");
      setTeamNameOpen(false);
      onSave(plan, nameToSave, activePreparadorId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar a equipe.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelectedSavedTeam() {
    if (!appliedSavedTeamName || saving || toolsBusy) return;
    if (!window.confirm(`Excluir a equipe salva “${appliedSavedTeamName}”?`)) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const teamNameToDelete = appliedSavedTeamName;
      await excluirEquipeNomeada(setores, teamNameToDelete);
      setAppliedSavedTeamName("");
      setAvailable([]);
      setCheckedAvailable([]);
      setCheckedTotal([]);
      setPreparadorId(null);
      window.dispatchEvent(new CustomEvent("bma:teams-changed", { detail: { setores } }));
      setAvailable([]);
      setCheckedAvailable([]);
      setCheckedTotal([]);
      setPreparadorId(null);
      setMessage(`Equipe “${teamNameToDelete}” removida da lista de equipes salvas.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao excluir a equipe salva.");
    } finally {
      setSaving(false);
    }
  }

  function editSelectedSavedTeam() {
    if (!appliedSavedTeamName) return;
    setTeamName(appliedSavedTeamName);
    setEditingTeamName(appliedSavedTeamName);
    setError("");
    setTeamNameOpen(true);
  }

  async function useSavedTeam() {
    if (!appliedSavedTeamName || pending.length || !planejador.trim() || toolsBusy || saving) return;
    setSaving(true);
    setError("");
    try {
      const canonicalPlanner = resolvePlannerIdentity(planejador, data?.profissionais ?? []);
      const plan = currentPlan(canonicalPlanner);
      if (persistTeam) await persistTeam(plan);
      else await salvarEquipe(plan);
      setPlanejador(canonicalPlanner);
      localStorage.setItem("pcm-planejador", canonicalPlanner);
      onSave(plan, appliedSavedTeamName || undefined, activePreparadorId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao aplicar a equipe salva.");
    } finally {
      setSaving(false);
    }
  }

  async function applyDefaultTeam() {
    if (!data || !planejador.trim() || saving || toolsBusy) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const identity = resolvePlannerIdentity(planejador, data.profissionais);
      const savedDefault = await obterEquipePadrao(setores, identity);
      if (!savedDefault) throw new Error("Nenhuma equipe padrão salva para este planejador e setor.");
      const reused = reutilizarEquipe(savedDefault, inicio, fim, calendar)
        .map((member) => configurarDiasDisponiveis(member, inicio, fim, calendar));
      setAvailable(reused);
      setAppliedSavedTeamName("");
      setPlanejador(identity);
      localStorage.setItem("pcm-planejador", identity);
      setMessage("Equipe padrão carregada. Revise as equipes e a disponibilidade para este período.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao carregar a equipe padrão.");
    } finally { setSaving(false); }
  }

  function applySavedTeamSelection(name: string) {
    const savedTeam = savedTeams.find((team) => team.nome === name);
    if (!savedTeam || saving || toolsBusy) return;
    setError("");
    setMessage("");
    try {
      const reused = reutilizarEquipe(savedTeam.planejamento, inicio, fim, calendar)
        .map((member) => {
          const configured = configurarDiasDisponiveis(member, inicio, fim, calendar);
          const jornada = configured.jornada || "adm";
          return {
            ...configured,
            jornada,
            dias_disponiveis: configured.dias_disponiveis?.length
              ? configured.dias_disponiveis
              : diasRegulares(inicio, fim, jornada, configured.equipe, calendar),
          };
        });
      const nextPreparadorId = preparadorId && reused.some((member) => chaveExecutante(member) === preparadorId)
        ? preparadorId : null;
      const plan: PlanejamentoEquipe = { ...savedTeam.planejamento, setores, inicio, fim, executantes: reused };
      setAvailable(reused);
      setAppliedSavedTeamName(savedTeam.nome);
      if (savedTeam.planejamento.planejador) setPlanejador(savedTeam.planejamento.planejador);
      setPreparadorId(nextPreparadorId);
      setCheckedAvailable([]);
      setCheckedTotal([]);
      setTeamPage(0);
      setExpandedMembers(new Set());
      setMessage(`Equipe “${savedTeam.nome}” aplicada. A disponibilidade foi atualizada para o período.`);
      onSave(plan, savedTeam.nome, nextPreparadorId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao aplicar a equipe salva.");
    }
  }

  async function saveCurrentTeam() {
    if (!data || !planejador.trim() || !available.length || pending.length || saving || toolsBusy) return;
    setSaving(true);
    setError("");
    try {
      const identity = resolvePlannerIdentity(planejador, data.profissionais);
      const plan = currentPlan(identity);
      if (persistTeam) await persistTeam(plan);
      else await salvarEquipe(plan);
      setPlanejador(identity);
      localStorage.setItem("pcm-planejador", identity);
      onSave(plan, appliedSavedTeamName || undefined, activePreparadorId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao salvar a equipe do planejamento.");
    } finally { setSaving(false); }
  }

  if (inline) {
    const showNfPendings = resourceTab === "pending" && isNfSector;
    const showNfLinks = resourceTab === "linked" && isNfSector;
    const sourceRows = resourceTab === "all" && isNfSector ? linkedEmployees
      : resourceTab === "available" ? availableEmployees
        : resourceTab === "unavailable" ? unavailableEmployees
        : resourceTab === "pending" && !isNfSector ? pending
          : resourceTab === "linked" && !isNfSector ? linkedEmployees : calculated;
    const visibleRows = sourceRows.filter(({ member, person }) => {
      const craft = person?.especialidades.find((item) => item.codigo === member.funcao);
      const query = normalize([person?.nome, member.matricula, member.funcao, craft?.descricao].join(" "));
      const journey = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada || "";
      return (!availabilitySearch.trim() || query.includes(normalize(availabilitySearch)))
        && (functionFilter === "all" || member.funcao === functionFilter)
        && (journeyFilter === "all" || journey === journeyFilter);
    });
    const visibleNfPendings = showNfPendings ? pendingNfRows.filter((row) =>
      !availabilitySearch.trim() || normalize(`${row.nome} ${row.motivo}`).includes(normalize(availabilitySearch))) : [];
    const visibleNfLinks = showNfLinks ? (nfConference?.vinculados ?? []).filter((row) => {
      const person = people.get(chaveExecutante({ orgid: row.orgid, matricula: row.matricula_bma }));
      const searchableLink = normalize([row.nome, row.orgid, row.matricula_bma, person?.nome, person?.setor, person?.local_trabalho].join(" "));
      return !availabilitySearch.trim() || searchableLink.includes(normalize(availabilitySearch));
    }) : [];
    const visibleCount = showNfPendings ? visibleNfPendings.length : showNfLinks ? visibleNfLinks.length : visibleRows.length;
    const inlinePageCount = Math.max(1, Math.ceil(visibleCount / INLINE_PAGE_SIZE));
    const inlinePage = Math.min(teamPage, inlinePageCount - 1);
    const pageRows = visibleRows.slice(inlinePage * INLINE_PAGE_SIZE, (inlinePage + 1) * INLINE_PAGE_SIZE);
    const pageNfPendings = visibleNfPendings.slice(inlinePage * INLINE_PAGE_SIZE, (inlinePage + 1) * INLINE_PAGE_SIZE);
    const pageNfLinks = visibleNfLinks.slice(inlinePage * INLINE_PAGE_SIZE, (inlinePage + 1) * INLINE_PAGE_SIZE);
    const linkedCount = isNfSector ? nfConference?.vinculados.length ?? 0 : linkedEmployees.length;
    const pendingCount = isNfSector ? pendingNfRows.length : pending.length;
    const unavailableCount = unavailableEmployees.length;
    const availableCountForPlanning = availableEmployees.length;
    const tabCounts = {
      all: isNfSector ? linkedEmployees.length : calculated.length,
      pending: pendingCount,
      linked: linkedCount,
      available: availableCountForPlanning,
      unavailable: unavailableCount,
    };
    const requiredPercent = totalHours > 0 ? Math.min(100, requiredHours / totalHours * 100) : 0;

    return <section className="space-y-2" aria-labelledby="labor-modal-title">
      {error && <p role="alert" className="rounded border border-danger/20 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
      {message && <p role="status" className="rounded border border-success/20 bg-success/5 px-3 py-2 text-xs text-success">{message}</p>}
      {loading ? <p role="status" className="py-6 text-center text-sm text-muted-foreground">Carregando equipe e disponibilidade...</p> : !data ? (
        <button type="button" onClick={() => setAttempt((value) => value + 1)} className={buttonClass}>Tentar novamente</button>
      ) : <>
        <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Indicadores dos recursos">
          <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><UsersRound size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{available.length}</strong><span className="text-[10px] text-muted-foreground">Executantes</span><span className="block text-[9px] text-muted-foreground">Salvos para o período</span></div></article>
          <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CalendarDays size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-success">{averageDays === null ? "—" : `${averageDays.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`}</strong><span className="text-[10px] text-muted-foreground">Média de disponibilidade</span></div></article>
          <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><Sigma size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{totalHours.toLocaleString("pt-BR")} H×H</strong><span className="text-[10px] text-muted-foreground">Capacidade total calculada</span></div></article>
          <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-border bg-surface-sunken p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-muted text-muted-foreground"><ListChecks size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{periodOrderCount}</strong><span className="text-[10px] text-muted-foreground">OTs no período</span><span className="block text-[9px] text-muted-foreground">{selectedOrderCount} selecionadas</span></div></article>
          <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-danger/15 bg-danger/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-danger/10 text-danger"><Info size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-danger">{specialtyPending}</strong><span className="text-[10px] text-danger">Especialidades faltando</span><span className="block text-[9px] text-muted-foreground">Para as OTs selecionadas</span></div></article>
        </section>
        <div className="grid min-w-0 items-start gap-2 xl:grid-cols-[minmax(0,1fr)_280px]">
          <section className="min-w-0 overflow-hidden rounded-md border border-border bg-surface-elevated" aria-label="Equipe do planejamento">
            <div role="tablist" aria-label="Filtrar executantes" className="flex flex-wrap border-b border-border bg-surface-sunken">
              {([
                ["all", "Equipe", tabCounts.all], ["pending", "Pendentes", tabCounts.pending],
                ["linked", "Vinculados", tabCounts.linked], ["available", "Disponíveis", tabCounts.available],
                ["unavailable", "Indisponíveis", tabCounts.unavailable],
              ] as const).map(([value, label, count]) => <button key={value} type="button" role="tab" aria-selected={resourceTab === value}
                onClick={() => { setResourceTab(value); setTeamPage(0); }}
                className={`inline-flex min-h-9 items-center gap-2 border-b-2 px-3 text-[10px] font-semibold transition-colors ${resourceTab === value ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                {label}<span className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-[9px] ${resourceTab === value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{count}</span>
              </button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
              <label className="flex h-9 min-w-[180px] flex-1 items-center gap-2 rounded border border-input bg-surface px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"><Search size={14} /><span className="sr-only">Buscar executante</span><input value={availabilitySearch} onChange={(event) => { setAvailabilitySearch(event.target.value); setTeamPage(0); }} placeholder="Buscar executante, matrícula ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" /></label>
              <select aria-label="Filtrar por função" value={functionFilter} onChange={(event) => { setFunctionFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as funções</option>{functionOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              <select aria-label="Selecionar equipe salva" value={appliedSavedTeamName} disabled={saving || toolsBusy || !savedTeams.length} onChange={(event) => applySavedTeamSelection(event.target.value)} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="">Selecionar equipe salva</option>{savedTeams.map((team) => <option key={team.nome} value={team.nome}>{team.nome} · {team.planejamento.executantes.length} pessoas</option>)}</select>
              {appliedSavedTeamName && <>
                <button type="button" aria-label="Editar equipe selecionada" title="Editar equipe selecionada" disabled={saving || toolsBusy} onClick={editSelectedSavedTeam} className="grid size-9 place-items-center rounded border border-input bg-surface text-primary hover:bg-primary/10"><Pencil size={14} /></button>
                <button type="button" aria-label="Excluir equipe selecionada" title="Excluir equipe selecionada" disabled={saving || toolsBusy} onClick={() => void deleteSelectedSavedTeam()} className="grid size-9 place-items-center rounded border border-danger/20 bg-surface text-danger hover:bg-danger/10"><Trash2 size={14} /></button>
              </>}
              <button type="button" disabled={saving || toolsBusy} onMouseDown={(event) => {
                event.preventDefault();
                setManualTeamName("");
                setManualTeamPlanner(planejador);
                setManualTeamSearch("");
                setManualTeamMembers([]);
                setError("");
                setManualTeamOpen(true);
              }} onClick={() => window.dispatchEvent(new CustomEvent("bma:open-manual-team"))} data-bma-manual-team-button className="pcm-small-button min-h-9 px-2.5"><UserPlus size={14} />Nova equipe</button>
              <select aria-label="Filtrar por equipe" value={journeyFilter} onChange={(event) => { setJourneyFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as equipes</option>{journeyOptions.map(([value, label]) => <option key={value || "empty"} value={value}>{label}</option>)}</select>
              <button type="button" onClick={() => { setAvailabilitySearch(""); setFunctionFilter("all"); setJourneyFilter("all"); setTeamPage(0); }} className="pcm-small-button min-h-9 px-2.5"><X size={14} />Limpar filtros</button>
            </div>
            <div className="max-h-[min(60vh,600px)] overflow-auto">
              <table className="w-full min-w-[900px] border-collapse text-left text-[11px]">
                <caption className="sr-only">Executantes, disponibilidade, especialidade e jornada</caption>
                <thead className="sticky top-0 z-10 bg-surface-sunken text-[10px] text-muted-foreground"><tr>
                  <th className="min-w-[155px] border-b border-border px-2 py-2">Executante</th>
                  <th className="min-w-[245px] border-b border-border px-2 py-2">Disponibilidade</th>
                  <th className="min-w-[140px] border-b border-border px-2 py-2">Função / Especialidade</th>
                  {!inline && <th className="min-w-[115px] border-b border-border px-2 py-2">H+H alocado</th>}
                  <th className="min-w-[105px] border-b border-border px-2 py-2">Equipe / Jornada</th>
                  <th className="w-20 border-b border-border px-2 py-2 text-right">Ações</th>
                </tr></thead>
                <tbody>
                  {showNfPendings ? pageNfPendings.map((row) => <tr key={`pending-${row.id}`} className="border-b border-border/70 hover:bg-primary/[0.025]">
                    <th scope="row" className="px-2 py-2"><strong className="block text-xs font-semibold text-foreground">{row.nome}</strong><span className="text-[9px] text-muted-foreground">SharePoint #{row.id}</span></th>
                    <td className="px-2 py-2"><span className="inline-flex rounded bg-warning/10 px-2 py-1 text-[10px] font-semibold text-warning">Pendente de vínculo</span><span className="mt-1 block max-w-[220px] truncate text-[9px] text-muted-foreground" title={row.motivo}>{row.motivo}</span></td>
                    <td className="px-2 py-2 text-[10px] text-muted-foreground">Aguardando associação ao BMA</td>{!inline && <td className="px-2 py-2 text-muted-foreground">—</td>}<td className="px-2 py-2 text-muted-foreground">—</td>
                    <td className="px-2 py-2 text-right"><details className="group relative inline-block"><summary aria-label={`Ações de ${row.nome}`} className="grid size-8 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={16} /></summary><div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 rounded border border-border bg-surface-elevated p-1 text-left shadow-card"><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setNfLinkPendingId(row.id); }} className="flex min-h-9 w-full items-center gap-2 rounded px-2 text-xs hover:bg-muted">Associar ao BMA</button></div></details></td>
                  </tr>) : showNfLinks ? pageNfLinks.map((row) => {
                    const person = people.get(chaveExecutante({ orgid: row.orgid, matricula: row.matricula_bma }));
                    return <tr key={`linked-${row.id}`} className="border-b border-border/70 hover:bg-primary/[0.025]">
                      <th scope="row" className="px-2 py-2"><strong className="block text-xs font-semibold text-foreground">{row.nome}</strong><span className="text-[9px] text-muted-foreground">SharePoint #{row.id}</span></th>
                      <td className="px-2 py-2"><span className="inline-flex rounded bg-success/10 px-2 py-1 text-[10px] font-semibold text-success">Vinculado ao BMA</span></td>
                      <td className="px-2 py-2"><strong className="block text-[10px] font-medium text-foreground">{person?.nome ?? "Cadastro BMA"}</strong><span className="text-[9px] text-muted-foreground">Matrícula {row.matricula_bma} · {person?.setor ?? row.orgid}</span></td>
                      {!inline && <td className="px-2 py-2 text-muted-foreground">—</td>}<td className="px-2 py-2 text-muted-foreground">—</td>
                      <td className="px-2 py-2 text-center"><CheckCircle2 size={15} className="mx-auto text-success" aria-label="Vínculo confirmado" /></td>
                    </tr>;
                  }) : pageRows.map(({ member, person, hours, regularDays, status }, pageIndex) => {
                    const key = chaveExecutante(member);
                    const craft = person?.especialidades.find((item) => item.codigo === member.funcao);
                    const schedule = member.jornada === "equipe" ? escalaPeriodo(inicio, fim, member.equipe, calendar) : null;
                    const specialDates = Object.fromEntries((schedule ?? []).filter((row) => row.marcacao).map((row) => [row.data, row.marcacao as string]));
                    const allocatedHours = allocatedHoursByMember.get(key) ?? 0;
                    const allocationFill = hours && hours.horas > 0 ? Math.min(100, allocatedHours / hours.horas * 100) : 0;
                    const journeyValue = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada || "";
                    const journeyLabel = member.jornada === "adm" ? "Jornada normal" : member.jornada === "equipe" ? (regularDays.length >= periodDays ? "Jornada normal" : "Jornada especial") : member.jornada || "Jornada pendente";
                    const initials = (person?.nome || member.matricula).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("pt-BR");
                    const expanded = !inline && expandedMembers.has(key);
                    const statusTone = status === "Disponível" ? "bg-success/10 text-success" : status === "Parcial" ? "bg-warning/10 text-warning" : status === "Indisponível" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground";
                    return <Fragment key={key}><tr className="border-b border-border/70 hover:bg-primary/[0.025]">
                      <th scope="row" className="px-2 py-2"><div className="flex min-w-0 items-center gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">{initials}</span><span className="min-w-0"><strong className="block truncate text-[10px] font-semibold text-foreground">{person?.nome || "Nome não informado"}</strong><span className="block text-[9px] text-muted-foreground">{member.matricula}</span>{preparadorId === key && <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[8px] font-bold text-warning"><Star size={9} className="fill-current" /> PREPARADOR</span>}</span></div></th>
                      <td className="px-2 py-1"><LaborAvailability compact inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(days) => update(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></td>
                      <td className="px-2 py-2"><strong className="block text-[10px] font-medium text-foreground">{craft?.descricao || member.funcao || "Função pendente"}</strong><span className="text-[9px] text-muted-foreground">{member.funcao || "Sem código"}</span></td>
                      {!inline && <td className="px-2 py-2"><strong className="block text-[10px] tabular-nums text-foreground">{allocatedHours.toLocaleString("pt-BR")} h</strong><div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${allocationFill}%` }} /></div><span className="text-[9px] text-muted-foreground">{hours?.dias ? `${(allocatedHours / hours.dias).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h/dia` : "Sem disponibilidade"}</span></td>}
                      <td className="px-2 py-2"><select aria-label={`Equipe ou jornada de ${member.matricula}`} value={journeyValue} onChange={(event) => {
                        const value = event.target.value;
                        if (/^equipe-[1-4]$/.test(value)) {
                          const team = Number(value.slice(-1));
                          update(key, { jornada: "equipe", equipe: team, ajustes_datas: {}, dias_disponiveis: diasRegulares(inicio, fim, "equipe", team, calendar) });
                        } else if (value === "adm") {
                          update(key, { jornada: "adm", equipe: null, ajustes_datas: {}, dias_disponiveis: diasRegulares(inicio, fim, "adm") });
                        } else if (value === "08-16" || value === "16-00" || value === "00-08") {
                          update(key, { jornada: value, equipe: null, ajustes_datas: {}, dias_disponiveis: [] });
                        }
                      }} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground"><option value="">Selecione</option><option value="adm">Administrativo</option>{[1, 2, 3, 4].map((team) => <option key={team} value={`equipe-${team}`}>Equipe {team}</option>)}{["08-16", "16-00", "00-08"].includes(member.jornada) && <option value={member.jornada}>Turno {member.jornada}</option>}</select><span className="mt-1 block text-[9px] text-muted-foreground">{journeyLabel}</span></td>
                      <td className="px-2 py-2 text-right"><div className="flex items-center justify-end gap-1"><button type="button" aria-label={`Editar disponibilidade de ${member.matricula}`} onClick={() => setExpandedMembers((current) => new Set(current).add(key))} className="grid size-8 place-items-center rounded text-primary hover:bg-muted"><Pencil size={14} /></button><details className="group relative inline-block"><summary aria-label={`Mais ações para ${member.matricula}`} className="grid size-8 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={16} /></summary><div role="menu" className="absolute right-0 top-full z-30 mt-1 w-52 rounded border border-border bg-surface-elevated p-1 text-left shadow-card"><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: [] }); setMessage(`${person?.nome || member.matricula} marcado indisponível por férias neste período.`); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted">Férias</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: [] }); setMessage(`${person?.nome || member.matricula} marcado indisponível por formação neste período.`); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted">Formação (treinamento)</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: regularDays }); setMessage(`${person?.nome || member.matricula}: escala restaurada para o período.`); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-[10px] hover:bg-muted">Restaurar escala</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); choosePreparer(member); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-[10px] hover:bg-muted">{preparadorId === key ? "Remover como preparador" : "Definir como preparador"}</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (preparadorId === key) setPreparadorId(null); transferToTotal([key]); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-[10px] text-danger hover:bg-danger/5">Remover da equipe</button></div></details></div></td>
                    </tr>
                    {expanded && <tr><td colSpan={6} className="border-b border-border bg-surface-sunken p-3"><div className="grid gap-3 xl:grid-cols-2"><div><strong className="text-[10px] font-semibold text-foreground">Editar disponibilidade</strong><div className="mt-2"><LaborAvailability inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(days) => update(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></div></div><div><strong className="text-[10px] font-semibold text-foreground">Escala oficial</strong>{schedule ? <div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-muted-foreground sm:grid-cols-3">{schedule.map((row) => <span key={row.data}>{row.data.split("-").reverse().join("/")} · {calendar?.legenda[row.turno]}{row.marcacao ? ` · ${row.marcacao}` : ""}</span>)}</div> : <p className="mt-2 text-[10px] text-muted-foreground">{journeyLabel}</p>}</div></div></td></tr>}</Fragment>;
                  })}
                  {!visibleCount && <tr><td colSpan={inline ? 5 : 6} className="px-4 py-10 text-center text-sm text-muted-foreground">{resourceTab === "pending" && nfConferenceLoading ? "Carregando conferência NF..." : "Nenhuma pessoa nesta aba para os filtros atuais."}</td></tr>}
                </tbody>
              </table>
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 py-2 text-[10px] text-muted-foreground"><span>{visibleCount ? `${inlinePage * INLINE_PAGE_SIZE + 1}–${Math.min((inlinePage + 1) * INLINE_PAGE_SIZE, visibleCount)} de ${visibleCount}` : "0 pessoas"}</span><div className="flex items-center gap-1.5"><button type="button" disabled={inlinePage === 0} onClick={() => setTeamPage(inlinePage - 1)} aria-label="Página anterior" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button><span>Página {inlinePage + 1} de {inlinePageCount}</span><button type="button" disabled={inlinePage >= inlinePageCount - 1} onClick={() => setTeamPage(inlinePage + 1)} aria-label="Próxima página" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button><label className="ml-2 flex items-center gap-1">Exibir 6 por página</label></div></footer>
          </section>
          <aside className="grid gap-2" aria-label="Resumo do planejamento">
            <section className="rounded-md border border-border bg-surface-elevated p-3">
              <h2 className="flex items-center gap-2 text-xs font-semibold text-foreground"><CheckCircle2 size={16} className="text-success" />Resumo do planejamento</h2>
              <p className="mt-3"><strong className="text-3xl font-bold text-primary">{selectedOrderCount}</strong><span className="ml-2 text-xs font-semibold text-foreground">OTs para distribuição</span></p>
              <p className="text-[10px] text-muted-foreground">de {periodOrderCount} no período</p>
              <div className="mt-3 grid gap-2 border-b border-border pb-3 text-[10px]">
                <p className="flex items-center justify-between"><span className="text-muted-foreground">Pessoas pendentes NF</span><strong className="text-danger">{pendingCount}</strong></p>
              </div>
              <div className="mt-3 grid gap-3">
                <div><strong className="block text-sm text-foreground">{totalHours.toLocaleString("pt-BR")} H+H</strong><span className="text-[10px] text-muted-foreground">Capacidade da equipe</span></div>
                <div>
                  <div className="flex justify-between gap-2"><strong className="text-sm text-foreground">{requiredHours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} H+H</strong><span className="text-[10px] text-muted-foreground">{Math.round(requiredPercent)}%</span></div>
                  <span className="text-[10px] text-muted-foreground">Carga necessária das OTs selecionadas</span>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${requiredPercent}%` }} /></div>
                </div>
                <div><strong className={`block text-sm ${totalHours >= requiredHours ? "text-foreground" : "text-danger"}`}>{(totalHours - requiredHours).toLocaleString("pt-BR", { maximumFractionDigits: 1, signDisplay: "always" })} H+H</strong><span className="text-[10px] text-muted-foreground">Saldo após a carga selecionada</span></div>
              </div>
              <div className="mt-4 grid gap-2"><button type="button" onClick={onViewOrders} className="pcm-small-button min-h-9 w-full justify-center"><ListChecks size={14} />Ver OTs selecionadas</button><button type="button" disabled={!onExportReport} onClick={onExportReport} className="pcm-small-button min-h-9 w-full justify-center"><Download size={14} />Relatório de carga</button><button type="button" disabled={!canContinue || saving || toolsBusy || loading} onClick={onContinue} className="pcm-primary-button min-h-12 w-full justify-center">Prosseguir para o cronograma <ChevronRight size={15} /></button></div>
            </section>
            <section className="rounded-md border border-warning/15 bg-warning/5 p-3"><h3 className="flex items-center gap-2 text-xs font-semibold text-foreground"><Info size={14} className="text-warning" />Dica</h3><p className="mt-1 text-[10px] leading-4 text-muted-foreground">{specialtyPending ? `Verifique as ${specialtyPending} especialidades pendentes antes de prosseguir para evitar replanejamento.` : "Confira a disponibilidade da equipe antes de prosseguir para o cronograma."}</p></section>
          </aside>
        </div>
      </>}
      {availabilityEditKey !== null && (() => {
        const editKey = availabilityEditKey;
        const row = calculated.find(({ member }) => chaveExecutante(member) === editKey);
        if (!row) return null;
        const schedule = row.member.jornada === "equipe" ? escalaPeriodo(inicio, fim, row.member.equipe, calendar) : null;
        const specialDates = Object.fromEntries((schedule ?? []).filter((item) => item.marcacao).map((item) => [item.data, item.marcacao as string]));
        const journey = row.member.jornada === "adm" ? "Administrativo" : row.member.jornada === "equipe" ? `Equipe ${row.member.equipe}` : row.member.jornada || "Jornada não definida";
        return <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-3" onClick={(event) => {
          if (event.target === event.currentTarget) setAvailabilityEditKey(null);
        }} onKeyDown={(event) => { if (event.key === "Escape") setAvailabilityEditKey(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="availability-edit-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface-elevated p-4 text-foreground shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div><p className="text-[10px] font-semibold uppercase text-primary">Disponibilidade do período</p><h2 id="availability-edit-title" className="mt-1 text-base font-semibold">{row.person?.nome || row.member.matricula}</h2><p className="text-[10px] text-muted-foreground">{row.member.matricula} · {journey}</p></div>
              <button type="button" aria-label="Fechar edição de disponibilidade" onClick={() => setAvailabilityEditKey(null)} className="grid size-8 shrink-0 place-items-center rounded border border-border text-muted-foreground hover:bg-muted"><X size={15} /></button>
            </header>
            <div className="py-3"><LaborAvailability inicio={inicio} fim={fim} matricula={row.member.matricula} disponiveis={row.member.dias_disponiveis ?? []} diasRegulares={row.regularDays} specialDates={specialDates} onChange={(days) => update(editKey, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></div>
            {schedule && <div className="border-t border-border pt-3"><h3 className="text-[10px] font-semibold text-foreground">Escala oficial</h3><div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-muted-foreground sm:grid-cols-3">{schedule.map((item) => <span key={item.data}>{item.data.split("-").reverse().join("/")} · {calendar?.legenda[item.turno]}{item.marcacao ? ` · ${item.marcacao}` : ""}</span>)}</div></div>}
            <footer className="mt-4 flex justify-end"><button type="button" onClick={() => setAvailabilityEditKey(null)} className="pcm-primary-button min-h-9">Concluído</button></footer>
          </section>
        </div>;
      })()}
      {nfLinkPendingId !== null && <NfAssetLinkDialog conference={nfConference} loading={nfConferenceLoading} disabled={saving || toolsBusy} pendingId={nfLinkPendingId} onClose={() => setNfLinkPendingId(null)} onConfirm={confirmNfLink} />}
    </section>;
  }

  const stageNames = ["Cadastro e conferência", "Seleção do efetivo", "Disponibilidade e capacidade"];
  const nextDisabled = saving || toolsBusy || loading
    || (step === 1 && (!data?.sincronizado_em
      || (data.verificacao_nf?.necessaria && !data.verificacao_nf.verificada)))
    || (step === 2 && !available.length);

  return (
    <dialog ref={dialog} open={inline || undefined} role={inline ? "region" : undefined}
      aria-modal={inline ? undefined : true}
      onCancel={(event) => { event.preventDefault(); if (!saving && !toolsBusy) onClose(); }}
      aria-labelledby="labor-modal-title"
      style={inline ? { position: "static", margin: 0, width: "100%", maxWidth: "none", maxHeight: "none" } : undefined}
      className={inline ? "block w-full max-w-none overflow-visible rounded-none border-0 bg-transparent p-0 text-foreground shadow-none" : "max-h-[96vh] w-[98vw] max-w-[1900px] overflow-y-auto rounded-xl border border-border bg-surface p-4 text-foreground shadow-2xl backdrop:bg-black/70 sm:p-5"}>
      <div className={`${inline ? "hidden" : ""} mb-4 flex flex-wrap items-start justify-between gap-4`}>
        <div className="min-w-0">
          {step === 3 && <p className="mb-1 text-[10px] font-bold uppercase text-primary">Planejamento de manutenção</p>}
          <h2 id="labor-modal-title" className="text-xl font-semibold text-foreground">{step === 1 ? "Definir mão de obra" : step === 2 ? "Selecionar efetivo" : "Dias disponíveis e capacidade"}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Etapa {step} de 3 · {stageNames[step - 1]}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            {step === 3 && <CalendarDays size={14} aria-hidden="true" />}
            Período: {inicio.split("-").reverse().join("/")} a {fim.split("-").reverse().join("/")} (inclusive).
          </p>
        </div>
        <div className="flex max-w-full flex-wrap justify-end gap-2">
          {step > 1 && <WorkflowNavigationButton type="button" direction="back" label="Voltar"
            onClick={() => { setError(""); setStep((current) => current - 1); }} disabled={saving || toolsBusy} />}
          <button type="button" onClick={onClose} disabled={saving || toolsBusy}
            className={buttonClass}>Cancelar</button>
          {step < 3 ? <WorkflowNavigationButton type="button" direction="next" label="Próximo" onClick={advance} disabled={nextDisabled} className="min-h-9" />
            : appliedSavedTeamName ? <>
              <button type="button" onClick={() => void useSavedTeam()}
                disabled={saving || toolsBusy || pending.length > 0 || !planejador.trim()}
                className="pcm-small-button">Aplicar ao período</button>
              <button type="button" title={`Atualizar a equipe ${appliedSavedTeamName}`} onClick={() => void saveNamedTeam(appliedSavedTeamName, true)}
                disabled={saving || toolsBusy || pending.length > 0 || !planejador.trim()}
                className="pcm-primary-button min-h-9">{saving ? <><Clock3 size={14} className="animate-spin" /> Salvando...</> : <><Save size={14} /> Atualizar equipe</>}</button>
              <button type="button" onClick={() => { setTeamName(""); setError(""); setTeamNameOpen(true); }}
                disabled={saving || toolsBusy || pending.length > 0 || !planejador.trim()}
                className="pcm-small-button">Salvar como nova</button>
            </> : <button type="button" onClick={() => { setTeamName(""); setError(""); setTeamNameOpen(true); }}
              disabled={saving || toolsBusy || pending.length > 0 || !planejador.trim()}
              className="pcm-primary-button min-h-9">{saving ? <><Clock3 size={14} className="animate-spin" /> Salvando...</> : <><Save size={14} /> Salvar equipe</>}</button>}
        </div>
      </div>
      {!inline && <ol className="mb-4 flex items-center rounded-lg border border-border bg-surface-sunken px-3 py-2" aria-label="Etapas da definição de equipe">
        {stageNames.map((name, index) => <li key={name} aria-current={step === index + 1 ? "step" : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2 text-[10px] sm:text-xs ${step === index + 1 ? "text-primary" : step > index + 1 ? "text-success" : "text-muted-foreground"}`}>
          <span className={`grid size-7 shrink-0 place-items-center rounded-full text-[10px] font-bold ${step === index + 1 ? "bg-primary text-primary-foreground ring-4 ring-primary/15" : step > index + 1 ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
            {step > index + 1 ? <CheckCircle2 size={16} aria-label="Concluída" /> : `0${index + 1}`}
          </span>
          <span className="min-w-0 truncate">{name}</span>
          {index < stageNames.length - 1 && <span aria-hidden="true" className={`mx-1 h-px min-w-2 flex-1 ${step > index + 1 ? "bg-success" : "bg-border"}`} />}
        </li>)}
      </ol>}
      {inline && <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><UsersRound size={17} /></span>
          <div><h2 id="labor-modal-title" className="text-base font-semibold text-foreground">Equipe do planejamento</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Gerencie os executantes, suas disponibilidades e a capacidade da equipe para o período.</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={saving || loading || toolsBusy || !planejador.trim()} onClick={() => void applyDefaultTeam()} className="pcm-small-button min-h-9">Usar equipe padrão</button>
          <button type="button" disabled={saving || toolsBusy || loading} onClick={() => { setSearch(""); setCheckedTotal([]); setEmployeePickerOpen(true); }} className="pcm-primary-button min-h-9"><UsersRound size={15} /> Adicionar funcionário</button>
          <button type="button" aria-label="Salvar equipe" title="Salvar equipe" disabled={saving || toolsBusy || loading || pending.length > 0 || !planejador.trim() || !available.length} onClick={() => void saveCurrentTeam()} className="pcm-small-button size-9 justify-center p-0">
            {saving ? <Clock3 size={15} className="animate-spin" /> : <Save size={15} />}
          </button>
        </div>
      </header>}
      {step === 1 && <LaborPlanningTools setores={setores} planejador={planejador} setPlanejador={setPlanejador}
        profissionais={data?.profissionais ?? []}
        plan={currentPlan} valid={!loading && !pending.length && available.length > 0}
        disabled={saving || loading} onApply={(plan, savedTeamName) => {
          setAvailable(reutilizarEquipe(plan, inicio, fim, calendar)
            .map((member) => configurarDiasDisponiveis(member, inicio, fim, calendar)));
          setAppliedSavedTeamName(savedTeamName ?? "");
          setCheckedAvailable([]); setCheckedTotal([]); setError("");
        }} onChanged={refreshLabor} onBusy={setToolsBusy} />}
      {error && <p role="alert" className="mb-4 text-sm text-danger">{error}</p>}
      {message && <p role="status" className="mb-3 text-xs text-success">{message}</p>}
      {loading ? <p>Carregando efetivo...</p> : !data ? (
        <button type="button" onClick={() => setAttempt((value) => value + 1)} className={buttonClass}>Tentar novamente</button>
      ) : !data.sincronizado_em ? (
        <p className="text-warning">Use “Atualizar mão de obra” neste modal para carregar o efetivo do BMA.</p>
      ) : (
        <>
          {step === 1 && <p className="mb-4 text-xs text-muted-foreground">
            {setores.some((sector) => sector.toUpperCase() === "RES-TC-NF")
              ? "NF: cadastro RES do BMA cruzado com os ativos da ListaFuncionario do SharePoint, sem filtro de setor/local no BMA."
              : `Inclui setor(es) ${setores.join(", ")} ou local de trabalho NFE.`} Atualizado em {new Intl.DateTimeFormat("pt-BR", {
              dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
            }).format(new Date(data.sincronizado_em))} (Brasília). A disponibilidade é definida manualmente.
          </p>}
          {step === 1 && data.verificacao_nf?.necessaria && <p className="mb-4 text-sm text-warning">
            {data.verificacao_nf.verificada
              ? `Ativos conferidos no SharePoint. ${data.verificacao_nf.pendentes} pessoa(s) sem vínculo, não incluídas no efetivo; confira acima.`
              : "NF ainda não conferido no SharePoint. Atualize a mão de obra e confirme os vínculos para selecionar somente ativos."}
          </p>}
          {step === 2 && <fieldset disabled={saving || toolsBusy}>
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              <section className="overflow-hidden rounded-lg border border-border bg-card">
                <header className="flex items-center justify-between gap-3 border-b border-border bg-surface-sunken px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">Efetivo total</h3><span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">{total.length}</span>
                </header>
                <div className="p-3">
                <label htmlFor="labor-search" className="sr-only">Buscar no efetivo total</label>
                <input id="labor-search" aria-label="Buscar no efetivo total" placeholder="Nome, matrícula, setor ou função"
                  value={search} onChange={(event) => { setSearch(event.target.value); setCheckedTotal([]); }}
                  className={`${inputClass} mb-2 w-full`} />
                <select id="labor-total" aria-label="Pessoas do efetivo total" multiple size={12} value={checkedTotal}
                  onChange={(event) => setCheckedTotal(Array.from(event.target.selectedOptions, (option) => option.value))}
                  className={`${inputClass} h-64 w-full`}>
                  {visibleTotal.map((person) => <option key={chaveExecutante(person)} value={chaveExecutante(person)}>{label(person)}</option>)}
                </select>
                {!visibleTotal.length && <p className="pt-3 text-center text-xs text-muted-foreground">Nenhuma pessoa encontrada.</p>}
                </div>
              </section>
              <div className="flex items-center justify-center gap-2 md:flex-col">
                <button type="button" aria-label="Adicionar selecionados" title="Adicionar selecionados" disabled={!checkedTotal.length}
                  onClick={() => transferToAvailable(checkedTotal)} className="pcm-small-button size-10 p-0"><ChevronRight size={17} /></button>
                <button type="button" aria-label="Adicionar todos os resultados da busca" title="Adicionar todos os resultados da busca" disabled={!visibleTotal.length}
                  onClick={() => transferToAvailable(visibleTotal.map(chaveExecutante))} className="pcm-small-button size-10 p-0"><ChevronsRight size={17} /></button>
                <button type="button" aria-label="Remover selecionados" title="Remover selecionados" disabled={!checkedAvailable.length}
                  onClick={() => transferToTotal(checkedAvailable)} className="pcm-small-button size-10 p-0"><ChevronLeft size={17} /></button>
                <button type="button" aria-label="Remover todos" title="Remover todos" disabled={!available.length}
                  onClick={() => transferToTotal(available.map(chaveExecutante))} className="pcm-small-button size-10 p-0"><ChevronsLeft size={17} /></button>
              </div>
              <section className="overflow-hidden rounded-lg border border-primary/25 bg-card">
                <header className="flex items-center justify-between gap-3 border-b border-border bg-primary/5 px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">Disponível para o planejamento</h3><span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">{available.length}</span>
                </header>
                <div className="p-3">
                <p className="mb-2 text-xs text-muted-foreground">Selecione pessoas e use as setas para transferir. Ctrl/Shift permite seleção múltipla.</p>
                <select id="labor-available" aria-label="Pessoas disponíveis para o planejamento" multiple size={12} value={checkedAvailable}
                  onChange={(event) => setCheckedAvailable(Array.from(event.target.selectedOptions, (option) => option.value))}
                  className={`${inputClass} h-64 w-full`}>
                  {available.map((member) => {
                    const person = people.get(chaveExecutante(member));
                    return <option key={chaveExecutante(member)} value={chaveExecutante(member)}>
                      {person ? label(person) : `${member.matricula} — não confirmado no efetivo; confira vínculo/cadastro ou remova`}
                    </option>;
                  })}
                </select>
                {!available.length && <p className="pt-3 text-center text-xs text-muted-foreground">Adicione pessoas do efetivo total.</p>}
                </div>
              </section>
            </div>
          </fieldset>}
          {step === 3 && inline && <div className="space-y-3">
            <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5" aria-label="Indicadores dos recursos">
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><ListChecks size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{selectedOrderCount}</strong><span className="text-[10px] text-muted-foreground">OTs selecionadas</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><UsersRound size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{available.length}</strong><span className="text-[10px] text-muted-foreground">Executantes</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CalendarDays size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{totalHours.toLocaleString("pt-BR")} h</strong><span className="text-[10px] text-muted-foreground">HH disponível</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-warning/20 bg-warning/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-warning/10 text-warning"><Sigma size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{requiredHours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h</strong><span className="text-[10px] text-muted-foreground">HH necessário</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CheckCircle2 size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-success">{(totalHours - requiredHours).toLocaleString("pt-BR", { maximumFractionDigits: 1, signDisplay: "always" })} h</strong><span className="text-[10px] text-muted-foreground">Saldo de capacidade</span></div></article>
            </section>
            <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
              <section className="min-w-0 overflow-hidden rounded-md border border-border bg-surface-elevated" aria-label="Equipe do planejamento">
                <div className="flex flex-wrap items-center gap-2 border-b border-border p-2.5">
                  <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded border border-input bg-surface px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"><Search size={14} /><span className="sr-only">Buscar executante</span><input value={availabilitySearch} onChange={(event) => { setAvailabilitySearch(event.target.value); setTeamPage(0); }} placeholder="Buscar por nome, matrícula ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" /></label>
                  <select aria-label="Filtrar por função" value={functionFilter} onChange={(event) => { setFunctionFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as funções</option>{functionOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  <select aria-label="Filtrar por equipe" value={journeyFilter} onChange={(event) => { setJourneyFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as equipes</option>{journeyOptions.map(([value, label]) => <option key={value || "empty"} value={value}>{label}</option>)}</select>
                  <select aria-label="Filtrar por status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todos os status</option><option value="Disponível">Disponível</option><option value="Parcial">Parcial</option><option value="Indisponível">Indisponível</option><option value="Pendente">Pendente</option></select>
                  <span className="ml-auto text-[10px] text-muted-foreground">{available.length} executantes</span>
                </div>
                <div className="max-h-[min(62vh,640px)] overflow-auto">
                  <table className="w-full min-w-[980px] border-collapse text-left text-[11px]"><caption className="sr-only">Executantes, equipe e disponibilidade por dia</caption>
                    <thead className="sticky top-0 z-10 bg-surface-sunken text-[10px] text-muted-foreground"><tr><th rowSpan={2} className="w-8 border-b border-border px-2 py-2">#</th><th rowSpan={2} className="min-w-[155px] border-b border-border px-2 py-2">Executante</th><th rowSpan={2} className="min-w-[115px] border-b border-border px-2 py-2">Função</th><th rowSpan={2} className="min-w-[100px] border-b border-border px-2 py-2">Equipe</th><th colSpan={Math.max(periodDays, 1)} className="border-b border-border px-1 py-1 text-center">Disponibilidade</th><th rowSpan={2} className="min-w-[55px] border-b border-border px-2 py-2 text-right">HH</th><th rowSpan={2} className="min-w-[85px] border-b border-border px-2 py-2">Status</th><th rowSpan={2} className="w-9 border-b border-border px-1 py-2">Ações</th></tr><tr>{daysBetween(inicio, fim).map((day) => <th key={day} className="min-w-[40px] border-b border-border px-1 py-1 text-center font-medium"><span className="block">{new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(".", "")}</span><span className="block tabular-nums">{day.slice(8, 10)}/{day.slice(5, 7)}</span></th>)}</tr></thead>
                    <tbody>{pagedCalculated.map(({ member, person, hours, status, regularDays }, pageIndex) => {
                      const key = chaveExecutante(member); const expanded = expandedMembers.has(key); const journeyValue = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada;
                      const schedule = member.jornada === "equipe" ? escalaPeriodo(inicio, fim, member.equipe, calendar) : null;
                      const specialDates = Object.fromEntries((schedule ?? []).filter((row) => row.marcacao).map((row) => [row.data, row.marcacao as string]));
                      const statusTone = status === "Disponível" ? "bg-success/10 text-success" : status === "Parcial" ? "bg-warning/10 text-warning" : status === "Indisponível" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground";
                      return <Fragment key={key}><tr className="border-b border-border/70 hover:bg-primary/[0.025]"><td className="px-2 py-1.5 text-center text-[10px] text-muted-foreground">{currentTeamPage * TEAM_PAGE_SIZE + pageIndex + 1}</td><th scope="row" className="px-2 py-1.5"><strong className="block text-[10px] font-semibold text-foreground">{person?.nome || "Nome não informado"}</strong><span className="text-[9px] text-muted-foreground">{member.matricula}</span>{preparadorId === key && <span className="mt-0.5 inline-flex min-h-[18px] items-center gap-1 rounded bg-warning/15 px-1.5 text-[8px] font-bold text-warning"><Star size={9} className="fill-current" /> PREPARADOR</span>}</th>
                        <td className="px-2 py-1.5"><select aria-label={`Função de ${member.matricula}`} value={member.funcao} onChange={(event) => update(key, { funcao: event.target.value })} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground"><option value="">Selecione</option>{person?.especialidades.filter((item, index, all) => all.findIndex((candidate) => candidate.codigo === item.codigo) === index).map((item) => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.descricao || "Sem descrição"}</option>)}</select></td>
                        <td className="px-2 py-1.5"><select aria-label={`Equipe de ${member.matricula}`} value={journeyValue} onChange={(event) => { const value = event.target.value; if (/^equipe-[1-4]$/.test(value)) { const team = Number(value.slice(-1)); update(key, { jornada: "equipe", equipe: team, ajustes_datas: {}, dias_disponiveis: diasRegulares(inicio, fim, "equipe", team, calendar) }); } else if (value === "adm" || value === "08-16" || value === "16-00" || value === "00-08") update(key, { jornada: value, equipe: null, ajustes_datas: {}, dias_disponiveis: value === "adm" ? diasRegulares(inicio, fim, "adm") : [] }); }} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1 text-[10px] text-foreground"><option value="">Selecione</option><option value="adm">ADM</option>{[1, 2, 3, 4].map((team) => <option key={team} value={`equipe-${team}`}>Equipe {team}</option>)}</select></td>
                        <td className="px-1 py-1"><LaborAvailability compact inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(days) => update(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></td><td className="px-2 py-1.5 text-right tabular-nums">{hours ? `${hours.horas.toLocaleString("pt-BR")} h` : "—"}</td><td className="px-2 py-1.5"><span className={`inline-flex min-h-5 items-center rounded px-2 text-[9px] font-semibold ${statusTone}`}>{status}</span></td><td className="px-1 py-1.5"><details className="group relative"><summary aria-label={`Ações de ${member.matricula}`} className="grid size-7 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={15} /></summary><div role="menu" className="absolute right-0 top-full z-30 mt-1 w-56 rounded border border-border bg-surface-elevated p-1 shadow-card"><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setExpandedMembers((current) => new Set(current).add(key)); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted">Editar disponibilidade</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: regularDays }); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted">Restaurar escala</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); choosePreparer(member); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted">{preparadorId === key ? "Remover como preparador" : "Definir como preparador"}</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (preparadorId === key) setPreparadorId(null); transferToTotal([key]); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] text-danger hover:bg-danger/5">Remover da equipe</button></div></details></td></tr>
                        {expanded && <tr><td colSpan={7 + periodDays} className="border-b border-border bg-surface-sunken p-3"><div className="grid gap-3 xl:grid-cols-2"><div><strong className="text-[10px] font-semibold text-foreground">Editar disponibilidade</strong><div className="mt-2"><LaborAvailability inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(days) => update(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></div></div><div><strong className="text-[10px] font-semibold text-foreground">Escala oficial</strong>{schedule ? <div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-muted-foreground sm:grid-cols-3">{schedule.map((row) => <span key={row.data}>{row.data.split("-").reverse().join("/")} · {calendar?.legenda[row.turno]}{row.marcacao ? ` · ${row.marcacao}` : ""}</span>)}</div> : <p className="mt-2 text-[10px] text-muted-foreground">{member.jornada === "adm" ? "Administrativo" : `Turno ${member.jornada || "não definido"}`}</p>}</div></div></td></tr>}</Fragment>;
                    })}</tbody>
                    {!pagedCalculated.length && <tbody><tr><td colSpan={7 + periodDays} className="px-4 py-8 text-center text-sm text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr></tbody>}
                  </table>
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 py-2 text-[10px] text-muted-foreground"><span>Mostrando {visibleCalculated.length ? currentTeamPage * TEAM_PAGE_SIZE + 1 : 0}–{Math.min((currentTeamPage + 1) * TEAM_PAGE_SIZE, visibleCalculated.length)} de {visibleCalculated.length} de {available.length} executantes</span><div className="flex items-center gap-1.5"><button type="button" disabled={currentTeamPage === 0} onClick={() => setTeamPage(currentTeamPage - 1)} aria-label="Página anterior de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button><span>Página {currentTeamPage + 1} de {teamPageCount}</span><button type="button" disabled={currentTeamPage >= teamPageCount - 1} onClick={() => setTeamPage(currentTeamPage + 1)} aria-label="Próxima página de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button><label className="ml-2 flex items-center gap-1">Exibir 8 por página</label></div></footer>
              </section>
              <aside className="sticky top-[80px] grid gap-2" aria-label="Resumo de recursos">
                <section className="rounded-md border border-border bg-surface-elevated p-3"><h3 className="text-xs font-semibold text-foreground">Utilização da equipe</h3><div className="mt-2 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${requiredHours > 0 ? Math.min(100, requiredHours / Math.max(totalHours, 1) * 100) : 0}%` }} /></div><strong className="text-xs tabular-nums text-foreground">{totalHours > 0 ? `${Math.round(requiredHours / totalHours * 100)}%` : "—"}</strong></div><p className="mt-2 text-[10px] text-muted-foreground">{requiredHours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h de {totalHours.toLocaleString("pt-BR")} h</p></section>
                <section className="rounded-md border border-border bg-surface-elevated p-3"><h3 className="text-xs font-semibold text-foreground">Distribuição por função</h3><ul className="mt-2 grid gap-2">{[...summary.values()].slice(0, 6).map((row) => <li key={row.label} className="flex items-center justify-between gap-2 text-[10px]"><span className="min-w-0 truncate text-muted-foreground">{row.label.split(" — ").at(-1)?.split(" (")[0]}</span><strong className="shrink-0 tabular-nums text-foreground">{row.hours.toLocaleString("pt-BR")} h</strong></li>)}</ul></section>
                <section className={`rounded-md border p-3 ${specialtyPending ? "border-warning/25 bg-warning/5" : "border-success/20 bg-success/5"}`}><h3 className="text-xs font-semibold text-foreground">{specialtyPending ? `${specialtyPending} especialidades pendentes` : "Especialidades verificadas"}</h3><p className="mt-1 text-[10px] text-muted-foreground">{specialtyPending ? "Verifique a Preparação antes de prosseguir." : "A equipe atual atende às especialidades necessárias."}</p></section>
                {pending.length > 0 && <section className="rounded-md border border-warning/25 bg-warning/5 p-3 text-[10px] text-warning">{pending.length} executantes com dados pendentes; confirme função e disponibilidade.</section>}
                <section className="rounded-md border border-warning/20 bg-warning/5 p-3 text-[10px] text-foreground"><strong>Preparador</strong><p className="mt-1">{preparadorName || "Não definido"}</p></section>
                <button type="button" disabled={!canContinue || saving || toolsBusy || loading} onClick={onContinue} className="pcm-primary-button min-h-12 w-full justify-center">Prosseguir para o cronograma <ChevronRight size={15} /></button>
              </aside>
            </div></div>}
            {!inline && <section className="space-y-2 rounded-lg border border-border bg-card p-2.5" aria-label="Executantes e disponibilidade">
            {inline ? <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5" aria-label="Indicadores dos recursos">
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><ListChecks size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{selectedOrderCount}</strong><span className="text-[10px] text-muted-foreground">OTs selecionadas</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><UsersRound size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{available.length}</strong><span className="text-[10px] text-muted-foreground">Executantes</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CalendarDays size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{totalHours.toLocaleString("pt-BR")} h</strong><span className="text-[10px] text-muted-foreground">HH disponível</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-warning/20 bg-warning/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-warning/10 text-warning"><Sigma size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{requiredHours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h</strong><span className="text-[10px] text-muted-foreground">HH necessário</span></div></article>
              <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CheckCircle2 size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-success">{(totalHours - requiredHours).toLocaleString("pt-BR", { maximumFractionDigits: 1, signDisplay: "always" })} h</strong><span className="text-[10px] text-muted-foreground">Saldo de capacidade</span></div></article>
            </section> : <section className="grid grid-cols-1 gap-2 sm:grid-cols-3" aria-label="Resumo da equipe">
              <article className="flex min-h-[76px] items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><UsersRound size={18} /></span>
                <div><strong className="block text-xl font-bold leading-6 text-foreground">{available.length}</strong><span className="text-[11px] text-muted-foreground">Executantes na equipe</span></div>
              </article>
              <article className="flex min-h-[76px] items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><CalendarDays size={18} /></span>
                <div><strong className="block text-xl font-bold leading-6 text-foreground">{averageDays === null ? "—" : `${averageDays.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`}</strong><span className="text-[11px] text-muted-foreground">Média de disponibilidade</span></div>
              </article>
              <article className="flex min-h-[76px] items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Sigma size={20} /></span>
                <div><strong className="block text-xl font-bold leading-6 text-foreground">{totalHours.toLocaleString("pt-BR")} H×H</strong><span className="text-[11px] text-muted-foreground">{pending.length ? "Capacidade calculada · parcial" : "Capacidade total calculada"}</span></div>
              </article>
            </section>}

            <p className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-warning/20 bg-warning/5 px-2.5 text-[11px] text-foreground">
              <Star size={13} className="fill-warning text-warning" aria-hidden="true" />
              <span>Preparador:</span><strong>{preparadorName || "não definido"}</strong>
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info/20 bg-info/5 px-3 py-2 text-[11px] leading-4 text-foreground/80">
              <p className="flex min-w-0 items-center gap-2"><Info size={15} className="shrink-0 text-info" />Clique nos dias para marcar ou desmarcar disponibilidade; dias fora da jornada contam como hora extra (8 h).</p>
              <details className="shrink-0"><summary className="cursor-pointer font-semibold text-primary">Saiba mais</summary><p className="mt-1 max-w-3xl text-muted-foreground">Administrativo considera segunda a sexta, exceto feriados nacionais. Equipes seguem a escala oficial, com dias F como folga. Marcar um dia fora da jornada registra hora extra de 8 h; a seleção pode ser salva na equipe.</p></details>
            </div>

            {inline && <section className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_280px]" aria-label="Equipe do planejamento">
              <div className="min-w-0 overflow-hidden rounded-md border border-border bg-surface-elevated">
                <div className="flex flex-wrap items-center gap-2 border-b border-border p-2.5">
                  <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded border border-input bg-surface px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
                    <Search size={14} aria-hidden="true" /><span className="sr-only">Buscar executante</span>
                    <input value={availabilitySearch} onChange={(event) => { setAvailabilitySearch(event.target.value); setTeamPage(0); }} placeholder="Buscar por nome, matrícula ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
                  </label>
                  <select aria-label="Filtrar por função" value={functionFilter} onChange={(event) => { setFunctionFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as funções</option>{functionOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  <select aria-label="Filtrar por equipe" value={journeyFilter} onChange={(event) => { setJourneyFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as equipes</option>{journeyOptions.map(([value, label]) => <option key={value || "empty"} value={value}>{label}</option>)}</select>
                  <select aria-label="Filtrar por status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todos os status</option><option value="Disponível">Disponível</option><option value="Parcial">Parcial</option><option value="Indisponível">Indisponível</option><option value="Pendente">Pendente</option></select>
                </div>
                <div className="max-h-[min(64vh,640px)] overflow-auto">
                  <table className="w-full min-w-[980px] border-collapse text-left text-[11px]">
                    <caption className="sr-only">Equipe do planejamento e disponibilidade diária</caption>
                    <thead className="sticky top-0 z-10 bg-surface-sunken text-[10px] text-muted-foreground">
                      <tr><th rowSpan={2} className="w-8 border-b border-border px-2 py-2">#</th><th rowSpan={2} className="min-w-[160px] border-b border-border px-2 py-2">Executante</th><th rowSpan={2} className="min-w-[125px] border-b border-border px-2 py-2">Função</th><th rowSpan={2} className="min-w-[105px] border-b border-border px-2 py-2">Equipe</th><th colSpan={Math.max(periodDays, 1)} className="border-b border-border px-1 py-1 text-center">Disponibilidade</th><th rowSpan={2} className="min-w-[60px] border-b border-border px-2 py-2 text-right">HH</th><th rowSpan={2} className="min-w-[86px] border-b border-border px-2 py-2">Status</th><th rowSpan={2} className="w-9 border-b border-border px-1 py-2">Ações</th></tr>
                      <tr>{daysBetween(inicio, fim).map((day) => <th key={day} className="min-w-[42px] border-b border-border px-1 py-1 text-center font-medium"><span className="block">{new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(".", "")}</span><span className="block tabular-nums">{day.slice(8, 10)}/{day.slice(5, 7)}</span></th>)}</tr>
                    </thead>
                    <tbody>{pagedCalculated.map(({ member, person, hours, status, regularDays }, pageIndex) => {
                      const key = chaveExecutante(member);
                      const schedule = member.jornada === "equipe" ? escalaPeriodo(inicio, fim, member.equipe, calendar) : null;
                      const specialDates = Object.fromEntries((schedule ?? []).filter((row) => row.marcacao).map((row) => [row.data, row.marcacao as string]));
                      const statusTone = status === "Disponível" ? "bg-success/10 text-success" : status === "Parcial" ? "bg-warning/10 text-warning" : status === "Indisponível" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground";
                      const journeyValue = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada;
                      const expanded = expandedMembers.has(key);
                      return <Fragment key={key}><tr className="border-b border-border/70 hover:bg-primary/[0.025]">
                        <td className="px-2 py-1.5 text-center text-[10px] text-muted-foreground">{currentTeamPage * TEAM_PAGE_SIZE + pageIndex + 1}</td>
                        <th scope="row" className="px-2 py-1.5"><div className="flex min-w-0 items-center gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{(person?.nome || member.matricula).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("pt-BR")}</span><span className="min-w-0"><strong className="block break-words text-[10px] font-semibold leading-4 text-foreground">{person?.nome || "Nome não informado"}</strong><span className="block text-[9px] font-normal text-muted-foreground">{member.matricula}</span>{preparadorId === key && <span className="mt-0.5 inline-flex min-h-[18px] items-center gap-1 rounded bg-warning/15 px-1.5 text-[8px] font-bold text-warning"><Star size={9} className="fill-current" aria-hidden="true" /> PREPARADOR</span>}</span></div></th>
                        <td className="px-2 py-1.5"><select aria-label={`Função de ${member.matricula}`} value={member.funcao} onChange={(event) => update(key, { funcao: event.target.value })} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground"><option value="">Selecione</option>{person?.especialidades.filter((item, index, all) => all.findIndex((candidate) => candidate.codigo === item.codigo) === index).map((item) => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.descricao || "Sem descrição"}</option>)}</select></td>
                        <td className="px-2 py-1.5"><select aria-label={`Equipe de ${member.matricula}`} value={journeyValue} onChange={(event) => { const value = event.target.value; if (/^equipe-[1-4]$/.test(value)) { const team = Number(value.slice(-1)); update(key, { jornada: "equipe", equipe: team, ajustes_datas: {}, dias_disponiveis: diasRegulares(inicio, fim, "equipe", team, calendar) }); } else if (value === "adm" || value === "08-16" || value === "16-00" || value === "00-08") update(key, { jornada: value, equipe: null, ajustes_datas: {}, dias_disponiveis: value === "adm" ? diasRegulares(inicio, fim, "adm") : [] }); }} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground"><option value="">Selecione</option><option value="adm">ADM</option>{[1, 2, 3, 4].map((team) => <option key={team} value={`equipe-${team}`}>Equipe {team}</option>)}{["08-16", "16-00", "00-08"].includes(member.jornada) && <option value={member.jornada}>{member.jornada} (anterior)</option>}</select></td>
                        <td className="px-1 py-1"><LaborAvailability compact inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(dias_disponiveis) => update(key, { dias_disponiveis })} canCopy={checkedAvailable.some((selected) => selected !== key)} onCopy={() => setAvailable((current) => current.map((candidate) => checkedAvailable.includes(chaveExecutante(candidate)) ? { ...candidate, dias_disponiveis: [...(member.dias_disponiveis ?? [])] } : candidate))} /></td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{hours ? `${hours.horas.toLocaleString("pt-BR")} h` : "—"}</td><td className="px-2 py-1.5"><span className={`inline-flex min-h-5 items-center rounded px-2 text-[9px] font-semibold ${statusTone}`}>{status}</span></td>
                        <td className="px-1 py-1.5"><details className="group relative"><summary aria-label={`Ações de ${member.matricula}`} aria-haspopup="menu" className="grid size-7 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={15} aria-hidden="true" /></summary><div role="menu" aria-label={`Ações de ${member.matricula}`} className="absolute right-0 top-full z-30 mt-1 w-56 rounded border border-border bg-surface-elevated p-1 shadow-card"><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setExpandedMembers((current) => new Set(current).add(key)); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><CalendarDays size={13} />Editar disponibilidade</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: regularDays }); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><CheckCircle2 size={13} />Restaurar escala</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); choosePreparer(member); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><Star size={13} className={preparadorId === key ? "fill-warning text-warning" : ""} />{preparadorId === key ? "Remover como preparador" : "Definir como preparador"}</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setExpandedMembers((current) => new Set(current).add(key)); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><ChevronDown size={13} />Ver detalhes</button><button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (preparadorId === key) setPreparadorId(null); transferToTotal([key]); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] text-danger hover:bg-danger/5"><X size={13} />Remover da equipe</button></div></details></td>
                      </tr>{expanded && <tr><td colSpan={7 + periodDays} className="border-b border-border bg-surface-sunken p-3"><div className="grid gap-3 xl:grid-cols-2"><div><strong className="text-[10px] font-semibold text-foreground">Editar disponibilidade</strong><div className="mt-2"><LaborAvailability inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(dias_disponiveis) => update(key, { dias_disponiveis })} canCopy={checkedAvailable.some((selected) => selected !== key)} onCopy={() => setAvailable((current) => current.map((candidate) => checkedAvailable.includes(chaveExecutante(candidate)) ? { ...candidate, dias_disponiveis: [...(member.dias_disponiveis ?? [])] } : candidate))} /></div></div><div><strong className="text-[10px] font-semibold text-foreground">Escala oficial</strong>{schedule ? <div className="mt-2 grid grid-cols-2 gap-1 text-[10px] text-muted-foreground sm:grid-cols-3">{schedule.map((row) => <span key={row.data}>{row.data.split("-").reverse().join("/")} · {calendar?.legenda[row.turno]}{row.marcacao ? ` · ${row.marcacao}` : ""}</span>)}</div> : <p className="mt-2 text-[10px] text-muted-foreground">{member.jornada === "adm" ? "Administrativo" : `Turno ${member.jornada || "não definido"}`}</p>}</div></div></td></tr>}</Fragment>;
                    })}</tbody>
                    {!pagedCalculated.length && <tbody><tr><td colSpan={7 + periodDays} className="px-4 py-8 text-center text-sm text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr></tbody>}
                  </table>
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 py-2 text-[10px] text-muted-foreground"><span>Mostrando {visibleCalculated.length ? currentTeamPage * TEAM_PAGE_SIZE + 1 : 0}–{Math.min((currentTeamPage + 1) * TEAM_PAGE_SIZE, visibleCalculated.length)} de {visibleCalculated.length} de {available.length} executantes</span><div className="flex items-center gap-1.5"><button type="button" disabled={currentTeamPage === 0} onClick={() => setTeamPage(currentTeamPage - 1)} aria-label="Página anterior de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button><span>Página {currentTeamPage + 1} de {teamPageCount}</span><button type="button" disabled={currentTeamPage >= teamPageCount - 1} onClick={() => setTeamPage(currentTeamPage + 1)} aria-label="Próxima página de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button><span className="ml-2">Exibir 8 por página</span></div></footer>
              </div>
              {inline && <aside className="sticky top-[80px] grid gap-2" aria-label="Resumo de recursos">
                <section className="rounded-md border border-border bg-surface-elevated p-3"><h3 className="text-xs font-semibold text-foreground">Utilização da equipe</h3><div className="mt-2 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${requiredHours > 0 ? Math.min(100, requiredHours / Math.max(totalHours, 1) * 100) : 0}%` }} /></div><strong className="text-xs tabular-nums text-foreground">{totalHours > 0 ? `${Math.round(requiredHours / totalHours * 100)}%` : "—"}</strong></div><p className="mt-2 text-[10px] text-muted-foreground">{requiredHours.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h de {totalHours.toLocaleString("pt-BR")} h</p></section>
                <section className="rounded-md border border-border bg-surface-elevated p-3"><h3 className="text-xs font-semibold text-foreground">Distribuição por função</h3><ul className="mt-2 grid gap-2">{[...summary.values()].slice(0, 6).map((row) => <li key={row.label} className="flex items-center justify-between gap-2 text-[10px]"><span className="min-w-0 truncate text-muted-foreground">{row.label.split(" — ").at(-1)?.split(" (")[0]}</span><strong className="shrink-0 tabular-nums text-foreground">{row.hours.toLocaleString("pt-BR")} h</strong></li>)}</ul></section>
                <section className={`rounded-md border p-3 ${specialtyPending ? "border-warning/25 bg-warning/5" : "border-success/20 bg-success/5"}`}><h3 className="text-xs font-semibold text-foreground">{specialtyPending ? `${specialtyPending} especialidades pendentes` : "Especialidades verificadas"}</h3><p className="mt-1 text-[10px] text-muted-foreground">{specialtyPending ? "Verifique a Preparação antes de prosseguir." : "A equipe atual atende às especialidades necessárias."}</p></section>
                {pending.length > 0 && <section className="rounded-md border border-warning/25 bg-warning/5 p-3 text-[10px] text-warning">{pending.length} executantes com dados pendentes; confirme função e disponibilidade.</section>}
                <section className="rounded-md border border-warning/20 bg-warning/5 p-3 text-[10px] text-foreground"><strong>Preparador</strong><p className="mt-1">{preparadorName || "Não definido"}</p></section>
                <button type="button" disabled={!canContinue || saving || toolsBusy || loading} onClick={onContinue} className="pcm-primary-button min-h-12 w-full justify-center">Prosseguir para o cronograma <ChevronRight size={15} /></button>
              </aside>}
            </section>}
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-md border border-input bg-surface px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
                  <Search size={15} aria-hidden="true" /><span className="sr-only">Buscar executante, matrícula ou função</span>
                  <input value={availabilitySearch} onChange={(event) => { setAvailabilitySearch(event.target.value); setTeamPage(0); }} placeholder="Buscar executante, matrícula ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
                </label>
                <label><span className="sr-only">Filtrar por função</span><select value={functionFilter} onChange={(event) => { setFunctionFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded-md border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as funções</option>{functionOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label><span className="sr-only">Filtrar por equipe ou jornada</span><select value={journeyFilter} onChange={(event) => { setJourneyFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded-md border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as equipes</option>{journeyOptions.map(([value, label]) => <option key={value || "empty"} value={value}>{label}</option>)}</select></label>
                <label><span className="sr-only">Filtrar por status de disponibilidade</span><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setTeamPage(0); }} className="h-9 max-w-full rounded-md border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todos os status</option><option value="Disponível">Disponível</option><option value="Parcial">Parcial</option><option value="Indisponível">Indisponível</option><option value="Pendente">Pendente</option></select></label>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[10px] text-muted-foreground" aria-label="Legenda de disponibilidade">
                  <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-success" />Disponível</span>
                  <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-muted-foreground/40" />Indisponível</span>
                  <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-muted-foreground" />Fim de semana</span>
                  <span className="inline-flex items-center gap-1"><i className="size-2 rounded-sm bg-warning" />Hora extra</span>
                  <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-warning" />Exceção de escala</span>
                </div>
                <button type="button" onClick={toggleExpandedAll} disabled={!visibleCalculated.length} aria-expanded={expandedAll}
                  className="pcm-small-button ml-auto min-h-9">
                  <ChevronDown size={14} className={expandedAll ? "rotate-180 transition-transform" : "transition-transform"} />{expandedAll ? "Recolher todos" : "Expandir todos"}
                </button>
              </div>

              <div className="max-h-[min(62vh,620px)] overflow-auto rounded border border-border" aria-live="polite">
                <table className="w-full min-w-[1020px] border-collapse text-left text-xs">
                  <caption className="sr-only">Equipe, disponibilidade diária e capacidade no período</caption>
                  <thead className="sticky top-0 z-10 bg-surface-sunken text-[10px] text-muted-foreground">
                    <tr>
                      <th rowSpan={2} className="w-8 border-b border-border px-2 py-2">#</th>
                      <th rowSpan={2} className="min-w-[155px] border-b border-border px-2 py-2">Executante</th>
                      <th rowSpan={2} className="min-w-[120px] border-b border-border px-2 py-2">Função</th>
                      <th rowSpan={2} className="min-w-[110px] border-b border-border px-2 py-2">Equipe</th>
                      <th colSpan={Math.max(periodDays, 1)} className="border-b border-border px-2 py-1 text-center">Disponibilidade</th>
                      <th rowSpan={2} className="min-w-[58px] border-b border-border px-2 py-2 text-right">HH</th>
                      <th rowSpan={2} className="min-w-[88px] border-b border-border px-2 py-2">Status</th>
                      <th rowSpan={2} className="w-10 border-b border-border px-2 py-2">Ações</th>
                    </tr>
                    <tr>{daysBetween(inicio, fim).map((day) => <th key={day} className="min-w-[42px] border-b border-border px-1 py-1 text-center font-medium">
                      <span className="block">{new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(".", "")}</span>
                      <span className="block tabular-nums">{day.slice(8, 10)}/{day.slice(5, 7)}</span>
                    </th>)}</tr>
                  </thead>
                  {pagedCalculated.map(({ member, person, hours, status, regularDays }, pageIndex) => {
                    const key = chaveExecutante(member);
                    const expanded = expandedMembers.has(key);
                    const journeyValue = member.jornada === "equipe" ? `equipe-${member.equipe}` : member.jornada;
                    const statusTone = status === "Disponível" ? "bg-success/10 text-success"
                      : status === "Parcial" ? "bg-warning/10 text-warning"
                        : status === "Indisponível" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground";
                    const schedule = member.jornada === "equipe" ? escalaPeriodo(inicio, fim, member.equipe, calendar) : null;
                    const specialDates = Object.fromEntries((schedule ?? []).filter((row) => row.marcacao).map((row) => [row.data, row.marcacao as string]));
                    return <tbody key={key} className="border-b border-border/70">
                      <tr className="hover:bg-primary/[0.025]">
                        <td className="px-2 py-1.5 text-center text-[10px] text-muted-foreground">{currentTeamPage * TEAM_PAGE_SIZE + pageIndex + 1}</td>
                        <th scope="row" className="px-2 py-1.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{(person?.nome || member.matricula).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("pt-BR")}</span>
                            <span className="min-w-0"><strong className="block break-words text-[10px] font-semibold leading-4 text-foreground">{person?.nome || "Nome não informado"}</strong><span className="block text-[9px] font-normal text-muted-foreground">{member.matricula}</span>
                              {preparadorId === key && <span className="mt-0.5 inline-flex min-h-[18px] items-center gap-1 rounded bg-warning/15 px-1.5 text-[8px] font-bold text-warning"><Star size={9} className="fill-current" aria-hidden="true" /> PREPARADOR</span>}
                            </span>
                          </div>
                        </th>
                        <td className="px-2 py-1.5"><select aria-label={`Função de ${member.matricula}`} value={member.funcao} onChange={(event) => update(key, { funcao: event.target.value })} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground">
                          <option value="">Selecione</option>{person?.especialidades.filter((item, index, all) => all.findIndex((candidate) => candidate.codigo === item.codigo) === index).map((item) => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.descricao || "Sem descrição"}</option>)}
                        </select></td>
                        <td className="px-2 py-1.5"><select aria-label={`Equipe de ${member.matricula}`} value={journeyValue} onChange={(event) => {
                          const value = event.target.value;
                          if (/^equipe-[1-4]$/.test(value)) {
                            const team = Number(value.slice(-1));
                            update(key, { jornada: "equipe", equipe: team, ajustes_datas: {}, dias_disponiveis: diasRegulares(inicio, fim, "equipe", team, calendar) });
                          } else if (value === "adm" || value === "08-16" || value === "16-00" || value === "00-08") {
                            update(key, { jornada: value, equipe: null, ajustes_datas: {}, dias_disponiveis: value === "adm" ? diasRegulares(inicio, fim, "adm") : [] });
                          }
                        }} className="h-8 w-full min-w-0 rounded border border-input bg-surface px-1.5 text-[10px] text-foreground">
                          <option value="">Selecione</option><option value="adm">ADM</option>{[1, 2, 3, 4].map((team) => <option key={team} value={`equipe-${team}`}>Equipe {team}</option>)}
                          {["08-16", "16-00", "00-08"].includes(member.jornada) && <option value={member.jornada}>{member.jornada} (anterior)</option>}
                        </select></td>
                        <td className="px-1 py-1"><LaborAvailability compact={inline} inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates}
                          onChange={(dias_disponiveis) => update(key, { dias_disponiveis })} canCopy={checkedAvailable.some((selected) => selected !== key)}
                          onCopy={() => setAvailable((current) => current.map((candidate) => checkedAvailable.includes(chaveExecutante(candidate)) ? { ...candidate, dias_disponiveis: [...(member.dias_disponiveis ?? [])] } : candidate))} /></td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{hours ? `${hours.horas.toLocaleString("pt-BR")} h` : "—"}</td>
                        <td className="px-2 py-1.5"><span className={`inline-flex min-h-5 items-center rounded px-2 text-[9px] font-semibold ${statusTone}`}>{status}</span></td>
                        <td className="px-1 py-1.5"><details className="group relative"><summary aria-label={`Ações de ${member.matricula}`} aria-haspopup="menu" className="grid size-7 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={15} aria-hidden="true" /></summary>
                          <div role="menu" aria-label={`Ações de ${member.matricula}`} className="absolute right-0 top-full z-30 mt-1 w-56 rounded border border-border bg-surface-elevated p-1 shadow-card">
                            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setExpandedMembers((current) => new Set(current).add(key)); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><CalendarDays size={13} />Editar disponibilidade</button>
                            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); update(key, { dias_disponiveis: regularDays }); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><CheckCircle2 size={13} />Restaurar disponibilidade conforme escala</button>
                            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); choosePreparer(member); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><Star size={13} className={preparadorId === key ? "fill-warning text-warning" : ""} />{preparadorId === key ? "Remover como preparador" : "Definir como preparador"}</button>
                            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); toggleExpandedMember(key); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><ChevronDown size={13} className={expanded ? "rotate-180" : ""} />{expanded ? "Ocultar detalhes" : "Ver detalhes"}</button>
                            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (preparadorId === key) setPreparadorId(null); transferToTotal([key]); }} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] text-danger hover:bg-danger/5"><X size={13} />Remover da equipe</button>
                          </div>
                        </details></td>
                      </tr>
                      {expanded && <tr><td colSpan={7 + periodDays} className="border-t border-border bg-surface-sunken p-3">
                        <div className="grid gap-3 xl:grid-cols-2"><div><strong className="text-[10px] font-semibold text-foreground">Editar disponibilidade · escala de referência</strong><div className="mt-2"><LaborAvailability inicio={inicio} fim={fim} matricula={member.matricula} disponiveis={member.dias_disponiveis ?? []} diasRegulares={regularDays} specialDates={specialDates} onChange={(dias_disponiveis) => update(key, { dias_disponiveis })} canCopy={checkedAvailable.some((selected) => selected !== key)} onCopy={() => setAvailable((current) => current.map((candidate) => checkedAvailable.includes(chaveExecutante(candidate)) ? { ...candidate, dias_disponiveis: [...(member.dias_disponiveis ?? [])] } : candidate))} /></div></div>
                          <div><strong className="text-[10px] font-semibold text-foreground">Escala oficial</strong>{member.jornada === "equipe" && schedule ? <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[10px] text-muted-foreground sm:grid-cols-3">{schedule.map((row) => <span key={row.data}>{row.data.split("-").reverse().join("/")} · {calendar?.legenda[row.turno]}{row.marcacao ? ` · ${row.marcacao}` : ""}</span>)}</div> : <p className="mt-2 text-[10px] text-muted-foreground">{member.jornada === "adm" ? "Administrativo" : `Turno ${member.jornada || "não definido"}`}</p>}</div></div>
                      </td></tr>}
                    </tbody>;
                  })}
                  {!pagedCalculated.length && <tbody><tr><td colSpan={7 + periodDays} className="px-4 py-8 text-center text-sm text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr></tbody>}
                </table>
              </div>
              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 py-2 text-[10px] text-muted-foreground">
                <span>Mostrando {visibleCalculated.length ? currentTeamPage * TEAM_PAGE_SIZE + 1 : 0}–{Math.min((currentTeamPage + 1) * TEAM_PAGE_SIZE, visibleCalculated.length)} de {visibleCalculated.length} de {available.length} executantes</span>
                <div className="flex items-center gap-1.5"><button type="button" disabled={currentTeamPage === 0} onClick={() => setTeamPage(currentTeamPage - 1)} aria-label="Página anterior de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button><span>Página {currentTeamPage + 1} de {teamPageCount}</span><button type="button" disabled={currentTeamPage >= teamPageCount - 1} onClick={() => setTeamPage(currentTeamPage + 1)} aria-label="Próxima página de executantes" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button><label className="ml-2 flex items-center gap-1">Exibir<select aria-label="Executantes por página" value={TEAM_PAGE_SIZE} onChange={() => setTeamPage(0)} className="h-7 rounded border border-border bg-surface px-1"><option value={8}>8</option></select></label></div>
              </footer>

            {pending.length > 0 && <p role="status" className="rounded-md border border-warning/25 bg-warning/5 px-3 py-2 text-[11px] text-warning">
              {pending.length} executante(s) pendente(s): confirme cadastro ativo, função e dias disponíveis. Eles não estão incluídos no somatório.
            </p>}
            <footer className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="inline-flex items-center gap-1.5"><UsersRound size={13} />{available.length} executantes cadastrados</span><span>{availableCount} com disponibilidade</span>{pending.length > 0 && <span className="text-warning">{pending.length} pendentes de validação</span>}</div>
              {data?.sincronizado_em && <span className="inline-flex items-center gap-1.5"><Clock3 size={13} />Última atualização: {new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(data.sincronizado_em))}</span>}
            </footer>
            <section className="rounded-lg border border-border bg-card p-3" aria-label="Somatório de horas por função">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold text-foreground">H×H disponível por função {pending.length ? "· parcial" : ""}</h3><span className="text-xs font-bold text-foreground">Total: {totalHours.toLocaleString("pt-BR")} H×H</span></div>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">{[...summary].map(([key, row]) => <span key={key} className="text-[10px] text-muted-foreground">{row.label}: <strong className="text-foreground">{row.count} · {row.hours.toLocaleString("pt-BR")} H×H</strong></span>)}</div>
            </section>
          </section>}
          {step === 3 && !planejador.trim() && <p className="mb-3 text-sm text-warning">Informe o planejador para salvar e identificar este planejamento.</p>}
        </>
      )}
      {inline && employeePickerOpen && <div className="fixed inset-0 z-[130] flex justify-end bg-black/45" onClick={(event) => {
        if (event.target === event.currentTarget) setEmployeePickerOpen(false);
      }} onKeyDown={(event) => { if (event.key === "Escape") setEmployeePickerOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="employee-picker-title" onClick={(event) => event.stopPropagation()}
          className="flex h-full w-full max-w-[520px] flex-col overflow-hidden border-l border-border bg-surface-elevated text-foreground shadow-2xl">
          <header className="flex items-start justify-between gap-3 border-b border-border p-4">
            <div><p className="text-[10px] font-semibold uppercase text-primary">Equipe do planejamento</p><h2 id="employee-picker-title" className="mt-1 text-lg font-semibold">Adicionar funcionários</h2><p className="mt-1 text-xs text-muted-foreground">Selecione pessoas do efetivo sincronizado.</p></div>
            <button type="button" aria-label="Fechar seleção de funcionários" onClick={() => setEmployeePickerOpen(false)} className="grid size-9 shrink-0 place-items-center rounded border border-border text-muted-foreground hover:bg-muted"><X size={16} /></button>
          </header>
          <div className="border-b border-border p-3">
            <label htmlFor="employee-picker-search" className="sr-only">Buscar funcionários disponíveis</label>
            <div className="flex h-10 items-center gap-2 rounded border border-input bg-surface px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"><Search size={15} /><input id="employee-picker-search" autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome, matrícula, setor ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" /></div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground"><span>{visibleTotal.length} disponíveis · {checkedTotal.length} selecionados</span><div className="flex gap-2"><button type="button" disabled={!visibleTotal.length} onClick={() => setCheckedTotal(visibleTotal.map(chaveExecutante))} className="font-semibold text-primary disabled:opacity-40">Selecionar filtrados</button><button type="button" disabled={!checkedTotal.length} onClick={() => setCheckedTotal([])} className="font-semibold text-primary disabled:opacity-40">Limpar</button></div></div>
          </div>
          <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {loading ? <p className="p-4 text-sm text-muted-foreground">Carregando efetivo...</p> : visibleTotal.map((person) => {
              const key = chaveExecutante(person);
              const checked = checkedTotal.includes(key);
              return <label key={key} className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-primary/[0.03]">
                <input type="checkbox" checked={checked} onChange={() => setCheckedTotal((current) => checked ? current.filter((value) => value !== key) : [...current, key])} className="mt-1 size-4 accent-primary" />
                <span className="min-w-0"><strong className="block text-sm text-foreground">{person.nome || "Nome não informado"}</strong><span className="mt-0.5 block text-[11px] text-muted-foreground">{person.matricula} · {person.setor || person.local_trabalho || "Setor não informado"}</span><span className="mt-0.5 block text-[10px] text-muted-foreground">{person.especialidades.map((craft) => craft.descricao || craft.codigo).join(", ") || "Função não informada"}</span></span>
              </label>;
            })}
            {!loading && !visibleTotal.length && <p className="p-4 text-center text-sm text-muted-foreground">Nenhum funcionário disponível corresponde à busca.</p>}
          </div>
          <footer className="flex items-center justify-between gap-3 border-t border-border p-3">
            <button type="button" onClick={() => setEmployeePickerOpen(false)} className="pcm-small-button min-h-9">Cancelar</button>
            <button type="button" disabled={!checkedTotal.length || saving || toolsBusy} onClick={() => { transferToAvailable(checkedTotal); setEmployeePickerOpen(false); }} className="pcm-primary-button min-h-9">Adicionar {checkedTotal.length ? `(${checkedTotal.length})` : "selecionados"}</button>
          </footer>
        </section>
      </div>}
      <div id="manual-team-overlay" hidden={!manualTeamOpen} className="fixed inset-0 z-[140] flex items-center justify-center bg-black/45 p-3 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setManualTeamOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="manual-team-title"
          className="max-h-[92dvh] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl">
        <form onSubmit={(event) => { event.preventDefault(); void saveManualTeam(); }}>
          <h3 id="manual-team-title" className="text-lg font-semibold text-foreground">Criar equipe MAT do BMA</h3>
          <p className="mt-1 text-sm text-muted-foreground">Selecione os usuários cadastrados no BMA e dê um nome para a equipe.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">Nome da equipe
              <input required maxLength={80} value={manualTeamName} onChange={(event) => setManualTeamName(event.target.value)} disabled={saving}
                placeholder="Ex.: Equipe MAT" className={`${inputClass} mt-1 block w-full`} />
            </label>
            <label className="block text-sm">Planejador
              <select required value={manualTeamPlanner} onChange={(event) => setManualTeamPlanner(event.target.value)} disabled={saving}
                className="mt-1 h-10 w-full rounded border border-input bg-surface px-3 text-sm text-foreground">
                <option value="">Selecione o planejador</option>
                {(data?.profissionais ?? []).filter((person) => String(person.matricula ?? "").trim() && String(person.nome ?? "").trim()).map((person) => <option key={chaveExecutante(person)} value={formatPlannerIdentity(person)}>{person.nome} · {person.matricula}</option>)}
              </select>
            </label>
          </div>
          <label className="mt-3 flex h-10 items-center gap-2 rounded border border-input bg-surface px-3 text-muted-foreground">
            <Search size={15} /><span className="sr-only">Buscar usuário do BMA</span>
            <input value={manualTeamSearch} onChange={(event) => setManualTeamSearch(event.target.value)} placeholder="Nome, matrícula ou função" className="w-full bg-transparent text-sm text-foreground outline-none" />
          </label>
          <div className="mt-3 max-h-72 overflow-y-auto rounded border border-border">
            {(data?.profissionais ?? []).filter((person) => {
              const text = normalize(`${person.nome} ${person.matricula} ${person.especialidades.map((craft) => craft.descricao ?? craft.codigo).join(" ")}`).toLocaleLowerCase("pt-BR");
              return !manualTeamSearch.trim() || text.includes(normalize(manualTeamSearch).toLocaleLowerCase("pt-BR"));
            }).map((person) => {
              const key = chaveExecutante(person);
              const checked = manualTeamMembers.includes(key);
              const principal = person.especialidades.find((craft) => craft.principal) ?? person.especialidades[0];
              return <label key={key} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-muted/60">
                <input type="checkbox" checked={checked} onChange={(event) => setManualTeamMembers((current) => event.target.checked ? [...current, key] : current.filter((item) => item !== key))} disabled={saving} />
                <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{person.nome}</strong><span className="block text-xs text-muted-foreground">{person.matricula} · {principal?.descricao ?? principal?.codigo ?? "Função não cadastrada"}</span></span>
              </label>;
            })}
          </div>
          {manualTeamMembers.length > 0 && <p className="mt-3 text-xs font-semibold text-primary">{manualTeamMembers.length} usuário(s) selecionado(s)</p>}
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setManualTeamOpen(false)} disabled={saving} className={buttonClass}>Cancelar</button>
            <button type="submit" disabled={saving || !manualTeamName.trim() || !manualTeamPlanner.trim() || !manualTeamMembers.length} className="pcm-primary-button">
              {saving ? "Salvando equipe..." : "Salvar Equipe MAT"}
            </button>
          </div>
        </form>
        </section>
      </div>
      <dialog ref={nameDialog} aria-labelledby="team-name-title"
        onCancel={(event) => { event.preventDefault(); setTeamNameOpen(false); }}
        className="w-[min(30rem,calc(100vw-2rem))] rounded-lg border border-border bg-card p-5 text-foreground shadow-2xl backdrop:bg-black/70">
        <form onSubmit={(event) => { event.preventDefault(); void saveNamedTeam(); }}>
          <h3 id="team-name-title" className="text-lg font-semibold text-foreground">{editingTeamName ? "Editar equipe" : appliedSavedTeamName ? "Salvar como nova equipe" : "Salvar equipe"}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{editingTeamName ? "Altere o nome da equipe selecionada. Os executantes serão mantidos." : "Dê um nome para reutilizar esta equipe em próximos planejamentos do mesmo setor. A equipe selecionada não será alterada."}</p>
          <label htmlFor="saved-team-name" className="mt-4 block text-sm">Nome da equipe
            <input id="saved-team-name" autoFocus required maxLength={80} value={teamName}
              onChange={(event) => setTeamName(event.target.value)} disabled={saving}
              className={`${inputClass} mt-1 block w-full`} />
          </label>
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setTeamNameOpen(false)} disabled={saving} className={buttonClass}>Cancelar</button>
            <button type="submit" disabled={saving || !teamName.trim() || pending.length > 0 || !planejador.trim()}
              className="pcm-primary-button">
              {saving ? "Calculando capacidade..." : "Confirmar equipe"}
            </button>
          </div>
        </form>
      </dialog>
    </dialog>
  );
}
