import { Fragment, useMemo, useState } from "react";
import { ArrowRight, BarChart3, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3, FileSpreadsheet, Link2, ListChecks, MoreVertical, Pencil, RotateCcw, Search, Sigma, Star, TriangleAlert, UsersRound } from "lucide-react";
import type { ConferenciaNf } from "@/services/api";
import { chaveExecutante, type ConfiguracaoExecutante, type Profissional } from "@/utils/laborPlanning";
import { normalize } from "@/utils/orderFilters";
import LaborAvailability from "@/components/LaborAvailability";

type StaffHours = { horas: number; dias: number };
export type LaborResourceRow = {
  member: ConfiguracaoExecutante;
  person?: Profissional;
  hours: StaffHours | null;
  status: string;
  regularDays: string[];
  specialDates: Record<string, string>;
};
type PendingLink = ConferenciaNf["pendentes"][number];
type ResourceTab = "all" | "pending" | "linked" | "unavailable" | "available";
type AllocationCounts = { linked: number; pending: number; noResource: number };
type Props = {
  inicio: string;
  fim: string;
  rows: LaborResourceRow[];
  pendingLinks: PendingLink[];
  nfConference: ConferenciaNf | null;
  nfRequired: boolean;
  selectedOrderCount: number;
  periodOrderCount: number;
  totalHours: number;
  averageDays: number | null;
  requiredHours: number;
  allocatedHoursByMember: Map<string, number>;
  allocatedTotalHours: number;
  specialtyPending: number;
  allocationCounts: AllocationCounts;
  preparadorId: string | null;
  canContinue: boolean;
  onUpdate: (key: string, change: Partial<ConfiguracaoExecutante>) => void;
  onChoosePreparer: (member: ConfiguracaoExecutante) => void;
  onOpenPendingLink: (id: number) => void;
  onRemove: (member: ConfiguracaoExecutante) => void;
  onContinue: () => void;
  onViewOrders?: () => void;
  onExportReport?: () => void;
};

const PAGE_SIZE = 6;

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("pt-BR");
}

function teamName(member: ConfiguracaoExecutante) {
  if (member.jornada === "equipe") return `Equipe ${member.equipe ?? "—"}`;
  if (member.jornada === "adm") return "Administrativo";
  return member.jornada || "Sem jornada";
}

function journeyName(member: ConfiguracaoExecutante) {
  if (member.jornada === "adm") return "Jornada normal";
  if (member.jornada === "equipe") return "Escala oficial";
  return member.jornada || "Jornada não definida";
}

export default function LaborResourceWorkspace({
  inicio, fim, rows, pendingLinks, nfConference, nfRequired, selectedOrderCount, periodOrderCount,
  totalHours, averageDays, requiredHours, allocatedHoursByMember, allocatedTotalHours,
  specialtyPending, allocationCounts, preparadorId, canContinue, onUpdate, onChoosePreparer,
  onOpenPendingLink, onRemove, onContinue, onViewOrders, onExportReport,
}: Props) {
  const [tab, setTab] = useState<ResourceTab>("all");
  const [query, setQuery] = useState("");
  const [functionFilter, setFunctionFilter] = useState("all");
  const [teamFilter, setTeamFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const linkedKeys = useMemo(() => new Set((nfConference?.vinculados ?? []).map((person) => `${person.orgid}:${person.matricula_bma}`)), [nfConference]);
  const isLinked = (member: ConfiguracaoExecutante) => !nfRequired || linkedKeys.has(chaveExecutante(member));
  const linkedRows = rows.filter(({ member }) => isLinked(member));
  const readyRows = linkedRows.filter(({ hours }) => hours !== null && hours.horas > 0);
  const unavailableRows = linkedRows.filter(({ hours }) => hours !== null && hours.horas <= 0);
  const functionOptions = [...new Set(rows.map(({ member }) => member.funcao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const teamOptions = [...new Set(rows.map(({ member }) => teamName(member)))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const matchingEmployees = (source: LaborResourceRow[]) => source.filter(({ member, person }) => {
    const specialty = person?.especialidades.find((craft) => craft.codigo === member.funcao);
    const text = normalize([person?.nome, member.matricula, member.funcao, specialty?.descricao, teamName(member)].join(" "));
    return (!query.trim() || text.includes(normalize(query)))
      && (functionFilter === "all" || member.funcao === functionFilter)
      && (teamFilter === "all" || teamName(member) === teamFilter);
  });
  const employeeRows = matchingEmployees(tab === "linked" ? linkedRows : tab === "unavailable" ? unavailableRows : tab === "available" ? readyRows : rows);
  const matchingPending = pendingLinks.filter((row) => !query.trim()
    || normalize(`${row.nome} ${row.motivo}`).includes(normalize(query)));
  const visibleCount = tab === "pending" ? matchingPending.length : employeeRows.length;
  const pageCount = Math.max(1, Math.ceil(visibleCount / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleEmployees = employeeRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const visiblePending = matchingPending.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const tabs: { key: ResourceTab; label: string; count: number }[] = [
    { key: "all", label: "Todas", count: selectedOrderCount || rows.length },
    { key: "pending", label: "Pendentes", count: pendingLinks.length },
    { key: "linked", label: "Vinculados", count: nfRequired ? nfConference?.vinculados.length ?? 0 : linkedRows.length },
    { key: "unavailable", label: "Indisponíveis", count: unavailableRows.length },
    { key: "available", label: "Disponíveis", count: readyRows.length },
  ];
  const allocatedPercent = totalHours > 0 ? Math.min(100, allocatedTotalHours / totalHours * 100) : 0;
  const utilizationPercent = selectedOrderCount > 0 ? Math.round(allocationCounts.linked / selectedOrderCount * 100) : 0;

  function setCurrentTab(next: ResourceTab) { setTab(next); setPage(1); }
  function toggleExpanded(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  function clearFilters() {
    setQuery(""); setFunctionFilter("all"); setTeamFilter("all"); setPage(1);
  }

  return <div className="space-y-2">
    <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5" aria-label="Indicadores dos recursos">
      <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><UsersRound size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{rows.length}</strong><span className="text-[10px] text-muted-foreground">Executantes</span><span className="block text-[9px] text-muted-foreground">Salvos para o período</span></div></article>
      <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-success/20 bg-success/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-success/10 text-success"><CalendarDays size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{averageDays === null ? "—" : `${averageDays.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} dias`}</strong><span className="text-[10px] text-muted-foreground">Média de disponibilidade</span></div></article>
      <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-primary/15 bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-primary/10 text-primary"><Sigma size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{totalHours.toLocaleString("pt-BR")} H×H</strong><span className="text-[10px] text-muted-foreground">Capacidade total calculada</span></div></article>
      <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-border bg-surface-elevated p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-muted text-muted-foreground"><ListChecks size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-foreground">{periodOrderCount}</strong><span className="text-[10px] text-muted-foreground">OTs no período</span><span className="block text-[9px] text-muted-foreground">{selectedOrderCount} selecionadas</span></div></article>
      <article className="flex min-h-[72px] items-center gap-2 rounded-md border border-danger/15 bg-danger/5 p-2.5"><span className="grid size-8 shrink-0 place-items-center rounded bg-danger/10 text-danger"><TriangleAlert size={17} /></span><div><strong className="block text-lg font-bold leading-5 text-danger">{specialtyPending}</strong><span className="text-[10px] text-danger">Especialidades faltando</span><span className="block text-[9px] text-muted-foreground">Para as OTs selecionadas</span></div></article>
    </section>

    <div className="grid min-w-0 items-start gap-2 xl:grid-cols-[minmax(0,1fr)_250px]">
      <section className="min-w-0 overflow-hidden rounded-md border border-border bg-surface-elevated" aria-label="Equipe do planejamento">
        <nav role="tablist" aria-label="Filtrar executantes" className="flex min-w-0 overflow-x-auto border-b border-border bg-surface-sunken">
          {tabs.map(({ key, label, count }) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setCurrentTab(key)}
            className={`inline-flex min-h-9 shrink-0 items-center gap-2 border-b-2 px-4 text-[10px] font-semibold transition-colors ${tab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:bg-muted"}`}>
            {label}<span className={`rounded-full px-1.5 py-0.5 text-[9px] ${tab === key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{count}</span>
          </button>)}
        </nav>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
          <label className="flex h-9 min-w-[190px] flex-1 items-center gap-2 rounded border border-input bg-surface px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"><Search size={14} /><span className="sr-only">Buscar executante, matrícula ou função</span><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Buscar executante, matrícula ou função..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" /></label>
          <select aria-label="Filtrar por função" value={functionFilter} onChange={(event) => { setFunctionFilter(event.target.value); setPage(1); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as funções</option>{functionOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select>
          <select aria-label="Filtrar por equipe" value={teamFilter} onChange={(event) => { setTeamFilter(event.target.value); setPage(1); }} className="h-9 max-w-full rounded border border-input bg-surface px-2 text-xs text-foreground"><option value="all">Todas as equipes</option>{teamOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select>
          <button type="button" onClick={clearFilters} className="pcm-small-button min-h-9"><RotateCcw size={14} />Limpar filtros</button>
        </div>
        {nfRequired && nfConference && !nfConference.verificada && tab === "pending" && <p role="status" className="border-b border-warning/20 bg-warning/5 px-3 py-2 text-[10px] text-warning">Atualize a conferência NF antes de confirmar vínculos.</p>}
        <div className="max-h-[min(60vh,620px)] overflow-auto" aria-live="polite">
          <table className="w-full min-w-[940px] table-fixed border-collapse text-left text-[10px]"><caption className="sr-only">Executantes, disponibilidade, especialidade, carga alocada e jornada</caption>
            <colgroup><col className="w-[17%]" /><col className="w-[27%]" /><col className="w-[19%]" /><col className="w-[14%]" /><col className="w-[15%]" /><col className="w-[8%]" /></colgroup>
            <thead className="sticky top-0 z-10 bg-surface-sunken text-[10px] font-semibold text-muted-foreground"><tr><th className="border-b border-border px-2 py-2">Executante</th><th className="border-b border-border px-2 py-2">Disponibilidade</th><th className="border-b border-border px-2 py-2">Função / Especialidade</th><th className="border-b border-border px-2 py-2">H+H alocado</th><th className="border-b border-border px-2 py-2">Equipe / Jornada</th><th className="border-b border-border px-2 py-2 text-center">Ações</th></tr></thead>
            {tab === "pending" ? <tbody>
              {visiblePending.map((pending) => <tr key={`pending-${pending.id}`} className="border-b border-border/70 hover:bg-primary/[0.025]">
                <th scope="row" className="px-2 py-2"><div className="flex min-w-0 items-center gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-warning/10 text-[9px] font-bold text-warning">{initials(pending.nome)}</span><span className="min-w-0"><strong className="block break-words text-[10px] text-foreground">{pending.nome}</strong><span className="block text-[9px] text-warning">Sem vínculo BMA</span></span></div></th>
                <td className="px-2 py-2 text-muted-foreground">—</td><td className="px-2 py-2 text-muted-foreground">{pending.motivo || "Aguardando associação ao BMA"}</td><td className="px-2 py-2 text-muted-foreground">—</td><td className="px-2 py-2 text-muted-foreground">—</td>
                <td className="px-2 py-2 text-center"><details className="group relative inline-block"><summary aria-label={`Ações de ${pending.nome}`} className="mx-auto grid size-7 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={15} /></summary><div role="menu" className="absolute right-0 top-full z-30 mt-1 w-44 rounded border border-border bg-surface-elevated p-1 text-left shadow-card"><button type="button" role="menuitem" onClick={() => onOpenPendingLink(pending.id)} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-[10px] hover:bg-muted"><Link2 size={13} />Associar ao BMA</button></div></details></td>
              </tr>)}
              {!visiblePending.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-muted-foreground">Nenhuma pessoa pendente corresponde aos filtros.</td></tr>}
            </tbody> : <tbody>
              {visibleEmployees.map((row, index) => {
                const key = chaveExecutante(row.member);
                const allocated = allocatedHoursByMember.get(key) ?? 0;
                const fill = row.hours?.horas ? Math.min(100, allocated / row.hours.horas * 100) : 0;
                const craft = row.person?.especialidades.find((item) => item.codigo === row.member.funcao);
                const isExpanded = expanded.has(key);
                const tone = row.status === "Disponível" ? "bg-success/10 text-success" : row.status === "Parcial" ? "bg-warning/10 text-warning" : row.status === "Indisponível" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground";
                return <Fragment key={key}>
                  <tr className="border-b border-border/70 hover:bg-primary/[0.025]">
                    <th scope="row" className="px-2 py-2"><div className="flex min-w-0 items-center gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">{initials(row.person?.nome || row.member.matricula)}</span><span className="min-w-0"><strong className="block break-words text-[10px] font-semibold text-foreground">{row.person?.nome || "Nome não informado"}</strong><span className="block text-[9px] text-muted-foreground">{row.member.matricula}</span>{preparadorId === key && <span className="mt-0.5 inline-flex items-center gap-1 text-[8px] font-bold text-warning"><Star size={9} className="fill-current" />Preparador</span>}</span></div></th>
                    <td className="px-1 py-1"><LaborAvailability compact inicio={inicio} fim={fim} matricula={row.member.matricula} disponiveis={row.member.dias_disponiveis ?? []} diasRegulares={row.regularDays} specialDates={row.specialDates} onChange={(days) => onUpdate(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></td>
                    <td className="px-2 py-2"><strong className="block text-[10px] font-medium text-foreground">{craft?.descricao || row.member.funcao || "Função pendente"}</strong><span className="block text-[9px] text-muted-foreground">{row.member.funcao || "Sem especialidade"}</span><span className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-[8px] font-semibold ${tone}`}>{row.status}</span></td>
                    <td className="px-2 py-2"><strong className="block text-[10px] tabular-nums text-foreground">{allocated.toLocaleString("pt-BR")} h</strong><span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${fill}%` }} /></span><span className="mt-1 block text-[9px] text-muted-foreground">{row.hours?.dias ? `${(row.hours.horas / row.hours.dias).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} h/dia` : "Sem capacidade"}</span></td>
                    <td className="px-2 py-2"><strong className="block text-[10px] font-medium text-foreground">{teamName(row.member)}</strong><span className="block text-[9px] text-muted-foreground">{journeyName(row.member)}</span></td>
                    <td className="px-1 py-2"><div className="flex items-center justify-center gap-1"><button type="button" aria-label={`Editar ${row.person?.nome ?? row.member.matricula}`} title="Editar disponibilidade" onClick={() => toggleExpanded(key)} className="grid size-7 place-items-center rounded text-primary hover:bg-muted"><Pencil size={14} /></button><details className="group relative"><summary aria-label={`Mais ações para ${row.person?.nome ?? row.member.matricula}`} className="grid size-7 cursor-pointer list-none place-items-center rounded text-primary hover:bg-muted"><MoreVertical size={15} /></summary><div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 rounded border border-border bg-surface-elevated p-1 shadow-card"><button type="button" role="menuitem" onClick={() => onChoosePreparer(row.member)} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><Star size={13} />{preparadorId === key ? "Remover como preparador" : "Definir como preparador"}</button><button type="button" role="menuitem" onClick={() => onUpdate(key, { dias_disponiveis: row.regularDays })} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] hover:bg-muted"><CheckCircle2 size={13} />Restaurar escala</button><button type="button" role="menuitem" onClick={() => onRemove(row.member)} className="flex min-h-8 w-full items-center gap-2 rounded px-2 text-left text-[10px] text-danger hover:bg-danger/5">Remover da equipe</button></div></details></div></td>
                  </tr>
                  {isExpanded && <tr><td colSpan={6} className="border-b border-border bg-surface-sunken p-3"><div className="grid gap-3 xl:grid-cols-2"><div><strong className="text-[10px] font-semibold text-foreground">Editar disponibilidade</strong><div className="mt-2"><LaborAvailability inicio={inicio} fim={fim} matricula={row.member.matricula} disponiveis={row.member.dias_disponiveis ?? []} diasRegulares={row.regularDays} specialDates={row.specialDates} onChange={(days) => onUpdate(key, { dias_disponiveis: days })} canCopy={false} onCopy={() => undefined} /></div></div><div><strong className="text-[10px] font-semibold text-foreground">Equipe / jornada</strong><p className="mt-2 text-[10px] text-muted-foreground">{teamName(row.member)} · {journeyName(row.member)}</p></div></div></td></tr>}
                </Fragment>;
              })}
              {!visibleEmployees.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-muted-foreground">Nenhum executante corresponde aos filtros.</td></tr>}
            </tbody>}
          </table>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-2 py-2 text-[10px] text-muted-foreground"><span>{visibleCount ? `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(currentPage * PAGE_SIZE, visibleCount)} de ${visibleCount}` : "0 resultados"}</span><div className="flex items-center gap-2"><button type="button" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} aria-label="Página anterior" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronLeft size={14} /></button><span>Página {currentPage} de {pageCount}</span><button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))} aria-label="Próxima página" className="grid size-7 place-items-center rounded border border-border disabled:opacity-40"><ChevronRight size={14} /></button><span className="ml-2">Exibir 6 por página</span></div></footer>
      </section>

      <aside className="grid gap-2" aria-label="Resumo do planejamento">
        <section className="rounded-md border border-border bg-surface-elevated p-3"><h2 className="flex items-center gap-2 text-xs font-semibold text-foreground"><CheckCircle2 size={16} className="text-success" />Resumo do planejamento</h2><strong className="mt-2 block text-3xl font-bold leading-none text-primary">{selectedOrderCount}</strong><p className="text-[10px] text-muted-foreground">OTs para distribuição de {periodOrderCount} no período</p><div className="mt-3 grid gap-2 border-b border-border pb-3 text-[10px]"><p className="flex items-center gap-2"><span className="size-2 rounded-full bg-success" />{allocationCounts.linked} vinculadas ({utilizationPercent}%)</p><p className="flex items-center gap-2"><span className="size-2 rounded-full bg-warning" />{allocationCounts.pending} pendentes</p><p className="flex items-center gap-2"><span className="size-2 rounded-full bg-danger" />{allocationCounts.noResource} sem recurso</p></div><div className="mt-3 grid gap-3"><div className="flex items-center gap-2"><Sigma size={17} className="text-primary" /><span><strong className="block text-xs">{totalHours.toLocaleString("pt-BR")} H+H</strong><small className="text-[9px] text-muted-foreground">Capacidade total</small></span></div><div className="flex items-center gap-2"><BarChart3 size={17} className="text-primary" /><span><strong className="block text-xs">{allocatedTotalHours.toLocaleString("pt-BR")} H+H</strong><small className="text-[9px] text-muted-foreground">Alocado ({Math.round(allocatedPercent)}%)</small></span></div><div className="flex items-center gap-2"><Clock3 size={17} className="text-primary" /><span><strong className="block text-xs">{Math.max(0, totalHours - allocatedTotalHours).toLocaleString("pt-BR")} H+H</strong><small className="text-[9px] text-muted-foreground">Disponível ({Math.max(0, 100 - Math.round(allocatedPercent))}%)</small></span></div></div>
          <div className="mt-3 grid gap-1.5"><button type="button" onClick={onViewOrders} className="pcm-small-button min-h-9 w-full justify-center"><ListChecks size={14} />Ver OTs selecionadas</button><button type="button" onClick={onExportReport} className="pcm-small-button min-h-9 w-full justify-center"><FileSpreadsheet size={14} />Relatório de carga</button><button type="button" disabled={!canContinue} onClick={onContinue} className="pcm-primary-button min-h-11 w-full justify-center">Prosseguir para o cronograma <ArrowRight size={15} /></button></div>
        </section>
        <section className="rounded-md border border-primary/10 bg-primary/5 p-3"><h3 className="flex items-center gap-2 text-xs font-semibold text-primary"><TriangleAlert size={14} />Dica</h3><p className="mt-1 text-[10px] leading-4 text-muted-foreground">Verifique as especialidades faltantes antes de prosseguir para evitar replanejamento.</p></section>
      </aside>
    </div>
  </div>;
}
