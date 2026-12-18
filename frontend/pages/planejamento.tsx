import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { AlertCircle, CheckCircle2, ClipboardList, Clock3, Database, Factory, Info, ListChecks, LoaderCircle, RefreshCw, Search, Trash2, X } from "lucide-react";
import BrandSignature from "@/components/BrandSignature";
import PlanningWorkflowSteps from "@/components/PlanningWorkflowSteps";
import WorkflowNavigationButton from "@/components/WorkflowNavigationButton";
import PlanejamentoOtsPage from "@/pages/planejamento/ots";
import AllocationPage from "@/pages/planejamento/alocacao";
import planningOptions from "@/data/planejamento-opcoes.json";
import {
  obterSincronizacao,
  obterUltimaSincronizacao,
  sincronizarOrdensTrabalho,
  listarOrdensTrabalho,
  limparOrdensLocais,
  type SyncRun,
} from "@/services/api";

const SYNC_POLL_INTERVAL_MS = 1200;
const syncStatusLabels: Record<SyncRun["status"], string> = {
  queued: "Na fila",
  running: "Em andamento",
  saving: "Gravando no SQL",
  completed: "Concluída",
  failed: "Falhou",
};

function isSyncActive(status: SyncRun["status"]): boolean {
  return status === "queued" || status === "running" || status === "saving";
}

function synchronizationProgress(run: SyncRun | null): number {
  if (!run) return 0;
  if (run.status === "completed") return 100;
  if (run.status === "failed") return 100;
  if (run.status === "saving") return 96;
  if (run.status === "queued") return 3;

  const stage = run.etapa.toLowerCase();
  if (stage.includes("autentic") || stage.includes("navegador") || stage.includes("wotrack")) return 12;
  if (stage.includes("concluido")) return 92;
  if (stage.includes("filha")) return 88;
  if (stage.includes("mao_de_obra")) return 92;
  if (stage.includes("oslc")) {
    return Math.min(86, 24 + run.pagina_atual * 8);
  }
  return 8;
}

async function watchSynchronization(
  jobId: string,
  onUpdate: (run: SyncRun) => void,
  isCancelled: () => boolean,
): Promise<SyncRun | null> {
  while (!isCancelled()) {
    const run = await obterSincronizacao(jobId);
    onUpdate(run);
    if (!isSyncActive(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, SYNC_POLL_INTERVAL_MS));
  }
  return null;
}

export default function PlanejamentoPage() {
  const router = useRouter();
  const workflowStage = Number(router.query.etapa) || 1;
  const routeSectors = Array.isArray(router.query.setor) ? router.query.setor : router.query.setor ? [router.query.setor] : [];
  const planId = typeof router.query.plano === "string" ? router.query.plano : "";
  const [sectors, setSectors] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>(["databricks"]);
  const [sectorQuery, setSectorQuery] = useState("");
  const [sectorMenuOpen, setSectorMenuOpen] = useState(false);
  const [activeSectorIndex, setActiveSectorIndex] = useState(0);
  const [syncRun, setSyncRun] = useState<SyncRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [error, setError] = useState("");
  const [planningStatusCounts, setPlanningStatusCounts] = useState({ planned: 0, partial: 0, unverified: 0 });

  const syncedSectors = syncRun?.status === "completed" ? syncRun.setores : [];
  const canContinue =
    !loading &&
    sectors.length > 0 &&
    sectors.length === syncedSectors.length &&
    sectors.every((sector) => syncedSectors.includes(sector));

  const availableSectors = planningOptions.setoresManutencao.filter((option) =>
    !sectors.includes(option) && option.toLowerCase().includes(sectorQuery.trim().toLowerCase()),
  );

  function addSector(code: string) {
    setSectors((current) => current.includes(code) ? current : [...current, code]);
    setSectorQuery("");
    setActiveSectorIndex(0);
    setSectorMenuOpen(true);
  }

  function handleSectorKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSectorMenuOpen(true);
      setActiveSectorIndex((current) => Math.min(current + 1, Math.max(availableSectors.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSectorIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter" && sectorMenuOpen && availableSectors[activeSectorIndex]) {
      event.preventDefault();
      addSector(availableSectors[activeSectorIndex]);
    } else if (event.key === "Escape") {
      setSectorMenuOpen(false);
    }
  }

  function handleSectorBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setSectorMenuOpen(false);
    }
  }

  useEffect(() => {
    if (!router.isReady || workflowStage !== 1) return;
    let cancelled = false;

    async function restoreLatestSync() {
      try {
        const latest = await obterUltimaSincronizacao();
        if (cancelled) return;
        if (!latest) {
          setLoading(false);
          return;
        }

        setSyncRun(latest);
        setSectors(latest.setores);
        setLoading(isSyncActive(latest.status));
        setSyncModalOpen(isSyncActive(latest.status));

        const finalRun = isSyncActive(latest.status)
          ? await watchSynchronization(latest.job_id, setSyncRun, () => cancelled)
          : latest;
        if (!finalRun || cancelled) return;

        setSyncRun(finalRun);
        setLoading(false);
        if (finalRun.status === "failed") {
          setError(finalRun.erro || finalRun.mensagem);
        }
      } catch (failure) {
        if (!cancelled) {
          setLoading(false);
          setError(failure instanceof Error ? failure.message : "Falha ao consultar a última atualização.");
        }
      }
    }

    void restoreLatestSync();
    return () => {
      cancelled = true;
    };
  }, [router.isReady, workflowStage]);

  async function handleSynchronize() {
    setLoading(true);
    setSyncModalOpen(true);
    setError("");
    setSyncRun(null);
    try {
      const { job_id: jobId } = await sincronizarOrdensTrabalho(sectors, sources);
      const finalRun = await watchSynchronization(jobId, setSyncRun, () => false);
      if (finalRun?.status === "failed") {
        setError(finalRun.erro || finalRun.mensagem);
      }
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : "Falha ao sincronizar OTs do BMA.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!router.isReady || workflowStage !== 1 || !sectors.length || loading) return;
    let cancelled = false;
    void listarOrdensTrabalho(sectors, ["PREPARED", "WSCH", "WFSCH"], ["E", "I", "S"])
      .then((orders) => {
        if (cancelled) return;
        let planned = 0;
        let partial = 0;
        let unverified = 0;
        for (const order of orders) {
          const dados = order.dados && typeof order.dados === "object" ? order.dados : {};
          const nested = dados.dados_adicionais && typeof dados.dados_adicionais === "object"
            ? dados.dados_adicionais as Record<string, unknown> : {};
          const start = String(order.schedstart ?? dados.schedstart ?? dados.Scheduled_Start_Date ?? "").trim();
          const sources = [nested.atribuicoes, dados.atribuicoes, dados.wplabor];
          let hasLabor = false;
          for (const source of sources) {
            if (!Array.isArray(source)) continue;
            hasLabor = source.some((item) => {
              if (!item || typeof item !== "object") return false;
              const row = item as Record<string, unknown>;
              const labor = String(row.laborcode ?? row.labor_code ?? row.matricula ?? "").trim();
              return !!labor;
            });
            if (hasLabor) break;
          }
          if (String(order.status).trim().toUpperCase() === "PREPARED" && start && hasLabor) planned += 1;
          else if (start || hasLabor) partial += 1;
          else unverified += 1;
        }
        setPlanningStatusCounts({ planned, partial, unverified });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [router.isReady, workflowStage, sectors, loading, syncRun?.status]);

  async function handleClearLocalOrders() {
    if (!sectors.length || loading) return;
    if (!window.confirm(`Apagar as OTs locais dos setores ${sectors.join(", ")}? Equipes e planejamentos não serão apagados.`)) return;
    setLoading(true);
    setError("");
    try {
      const result = await limparOrdensLocais(sectors);
      setSyncRun(null);
      setError("");
      setSyncModalOpen(false);
      window.alert(`${new Intl.NumberFormat("pt-BR").format(result.removed)} OT(s) locais apagada(s).`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha ao limpar as OTs locais.");
    } finally {
      setLoading(false);
    }
  }

  function handleContinue() {
    void router.push({ pathname: "/planejamento", query: { etapa: "2", setor: sectors, ...(planId ? { plano: planId } : {}) } });
  }

  function handlePlanCreated(createdPlanId: string) {
    void router.push({ pathname: "/planejamento", query: { etapa: "4", fase: "3", setor: routeSectors, plano: createdPlanId } });
  }

  if (router.isReady && workflowStage === 2) {
    return <PlanejamentoOtsPage sectors={routeSectors} planId={planId || undefined} mode="selection" onPlanCreated={handlePlanCreated} />;
  }
  if (router.isReady && workflowStage === 3) {
    return <PlanejamentoOtsPage sectors={routeSectors} planId={planId || undefined}
      mode="resources" onPlanCreated={handlePlanCreated} />;
  }
  if (router.isReady && workflowStage === 4) {
    return planId
      ? <AllocationPage planId={planId} />
      : <PlanejamentoOtsPage sectors={routeSectors} mode="resources" onPlanCreated={handlePlanCreated} />;
  }

  return (
    <>
      <Head>
        <title>Coleta BMA | Planning & Scheduling Michelin</title>
      </Head>
      <main className="pcm-workspace mx-auto min-h-screen w-full min-w-0 max-w-none px-4 py-6 lg:px-7">
        <div className="w-full max-w-7xl">
          <PlanningWorkflowSteps active={1} selectedSectors={sectors} />
        </div>

        <section className="mx-auto w-full max-w-[1240px] overflow-hidden rounded-xl border border-border bg-surface-elevated shadow-card" aria-labelledby="collection-title">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-5 py-4 sm:px-8 lg:px-10">
            <div className="flex min-w-0 items-center gap-4">
              <BrandSignature height={56} priority className="w-[84px]" />
              <div className="min-w-0">
                <span className="inline-flex rounded-full border border-primary/15 bg-primary/5 px-2.5 py-1 text-[11px] font-semibold text-primary">Etapa 01 · Coleta de Dados</span>
                <h1 id="collection-title" className="mt-2 text-2xl font-semibold leading-tight text-foreground sm:text-[27px]">Coleta de OTs do BMA</h1>
                <p className="mt-1 text-sm text-muted-foreground">Selecione os setores e atualize as ordens disponíveis para planejamento.</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <Database size={16} className="text-primary" aria-hidden="true" /> Banco local de planejamento
            </span>
          </header>

          <div className="w-full px-5 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6">
          <section className="grid min-w-0 gap-6 border-b border-border py-4 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-8" aria-label="Coleta e disponibilidade da carteira">
          <fieldset className="min-w-0">
            <legend className="flex items-center gap-2 text-base font-semibold text-foreground"><Factory size={18} className="text-primary" aria-hidden="true" /> Selecione os setores de manutenção</legend>
            <p className="mt-1 text-[13px] text-muted-foreground">Escolha um ou mais setores para consultar as OTs no BMA.</p>
            <div className="mb-3 mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground" aria-live="polite">
                <strong className="font-semibold text-foreground">{sectors.length}</strong> de {planningOptions.setoresManutencao.length} setores selecionados
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSectors([...planningOptions.setoresManutencao]);
                    setSectorQuery("");
                  }}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-xs font-medium text-primary transition hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <ListChecks size={15} aria-hidden="true" /> Selecionar todos
                </button>
                <button
                  type="button"
                  onClick={() => setSectors([])}
                  disabled={sectors.length === 0}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-xs font-medium text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X size={14} aria-hidden="true" /> Limpar seleção
                </button>
              </div>
            </div>

            <div className="relative" onBlur={handleSectorBlur}>
              <label htmlFor="sector-combobox" className="sr-only">Buscar setor de manutenção</label>
              <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                id="sector-combobox"
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={sectorMenuOpen}
                aria-controls="sector-options"
                aria-activedescendant={sectorMenuOpen && availableSectors[activeSectorIndex]
                  ? `sector-option-${activeSectorIndex}`
                  : undefined}
                autoComplete="off"
                value={sectorQuery}
                onFocus={() => setSectorMenuOpen(true)}
                onChange={(event) => {
                  setSectorQuery(event.target.value);
                  setActiveSectorIndex(0);
                  setSectorMenuOpen(true);
                }}
                onKeyDown={handleSectorKeyDown}
                placeholder="Buscar setor por código ou nome..."
                className="block h-11 w-full min-w-0 rounded-[10px] border border-border bg-surface py-2.5 pl-11 pr-4 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
              {sectorMenuOpen && (
                <ul
                  id="sector-options"
                  role="listbox"
                  aria-multiselectable="true"
                  className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg"
                >
                  {availableSectors.length ? availableSectors.map((option, index) => (
                    <li
                      id={`sector-option-${index}`}
                      key={option}
                      role="option"
                      aria-selected={index === activeSectorIndex}
                      className={`cursor-pointer px-4 py-2.5 text-sm text-foreground hover:bg-secondary ${index === activeSectorIndex ? "bg-secondary font-medium" : ""}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => addSector(option)}
                    >
                      {option}
                    </li>
                  )) : (
                    <li className="px-4 py-3 text-sm text-muted-foreground">Nenhum setor encontrado.</li>
                  )}
                </ul>
              )}
            </div>

            {sectors.length > 0 && (
              <ul className="mt-3 flex min-h-9 flex-wrap items-start gap-2" aria-label="Setores selecionados">
                {sectors.map((sector) => (
                  <li key={sector}>
                    <button
                      type="button"
                      onClick={() => setSectors((current) => current.filter((item) => item !== sector))}
                      aria-label={`Remover setor ${sector}`}
                      className="inline-flex min-h-9 items-center gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-medium text-primary transition hover:border-rose-400 hover:bg-rose-400/5 hover:text-rose-600"
                    >
                      {sector} <X size={13} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <fieldset className="mt-5 border-t border-border pt-4" aria-label="Fonte da coleta">
              <legend className="text-sm font-semibold text-foreground">Fonte dos dados</legend>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {([
                  ["databricks", "Databricks"],
                  ["selenium", "Selenium / BMA"],
                ] as const).map(([source, label]) => (
                  <label key={source} className="flex min-h-11 items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={sources.includes(source)}
                      onChange={(event) => setSources((current) => event.target.checked
                        ? [...new Set([...current, source])]
                        : current.filter((item) => item !== source))}
                      className="size-4 accent-primary"
                    />
                    {label}
                  </label>
                ))}
              </div>
              {sources.length === 0 && (
                <p className="mt-2 text-xs text-danger" role="alert">Selecione pelo menos uma fonte de coleta.</p>
              )}
              <button
                type="button"
                onClick={() => void handleClearLocalOrders()}
                disabled={sectors.length === 0 || loading}
                className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-md border border-danger/30 px-3 py-2 text-xs font-semibold text-danger transition hover:bg-danger/5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 size={15} aria-hidden="true" /> Apagar banco de dados das OTs
              </button>
            </fieldset>
          </fieldset>
          <aside className="min-w-0 rounded-xl border border-success/20 bg-success/5 p-5 sm:p-[22px] xl:min-w-[280px] xl:max-w-[320px]" aria-label="Situação da carteira">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><ClipboardList size={18} className="text-primary" aria-hidden="true" /> Situação da carteira</h2>
                <p className="mt-1 text-xs text-muted-foreground">Confira os dados da última coleta realizada.</p>
              </div>
              <span className={`inline-flex max-w-full items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold ${canContinue ? "bg-success/10 text-success" : "bg-surface-elevated/80 text-muted-foreground"}`}>
                {canContinue ? <CheckCircle2 size={16} aria-hidden="true" /> : <Database size={16} aria-hidden="true" />}
                {canContinue ? "Carteira disponível para planejar" : loading ? "Atualizando carteira..." : sectors.length ? "Coleta indisponível para esta seleção" : "Nenhum setor selecionado"}
              </span>
            </div>
            <dl className="mt-4 grid grid-cols-1 gap-4 border-t border-success/15 pt-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">OTs na última coleta</dt>
                <dd className="mt-1 text-3xl font-semibold tabular-nums text-foreground">{syncRun?.status === "completed" ? new Intl.NumberFormat("pt-BR").format(syncRun.ots_salvas) : "—"}</dd>
                <dd className="text-xs text-muted-foreground">ordens de trabalho</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 size={13} aria-hidden="true" /> Última atualização</dt>
                <dd className="mt-2 text-sm font-semibold leading-5 text-foreground">{syncRun?.status === "completed" && syncRun.concluida_em
                  ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(syncRun.concluida_em)).replace(", ", " às ")
                  : "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Já planejadas</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-success">{planningStatusCounts.planned}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Parciais / não verificadas</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{planningStatusCounts.partial} / {planningStatusCounts.unverified}</dd>
              </div>
            </dl>
          </aside>
          </section>

          <div className="grid grid-cols-1 gap-4 border-b border-border py-4 sm:grid-cols-2 sm:items-start xl:gap-14">
            <div className="flex min-w-0 flex-col items-center gap-2">
              <button type="button" disabled={sectors.length === 0 || sources.length === 0 || loading} onClick={handleSynchronize}
                className={`${canContinue
                  ? "inline-flex min-h-11 w-full max-w-[260px] items-center justify-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-primary shadow-sm transition hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60"
                  : "pcm-primary-button min-h-11 w-full max-w-[260px] justify-center gap-2"}`}>
                {loading ? <><LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> Atualizando...</> : <><RefreshCw size={16} aria-hidden="true" /> Atualizar</>}
              </button>
              <p className="w-full max-w-[260px] text-center text-xs text-muted-foreground">
                {sources.length === 1 && sources[0] === "databricks" ? "Buscar dados no Databricks." : sources.length === 1 && sources[0] === "selenium" ? "Buscar dados no BMA pelo Selenium." : sources.length > 1 ? "Buscar dados no Databricks e pelo Selenium/BMA." : "Selecione uma fonte de coleta."}
              </p>
            </div>
            {(canContinue || loading) && (
              <div className="flex min-w-0 flex-col items-center gap-2">
                <WorkflowNavigationButton
                  type="button"
                  direction="next"
                  onClick={handleContinue}
                  disabled={loading || !canContinue}
                  label="Prosseguir"
                  className="min-h-11 w-full max-w-[260px] justify-center gap-2"
                />
                <p className="w-full max-w-[260px] text-center text-xs text-muted-foreground">
                  {loading ? "Aguarde a atualização terminar." : `Usar ${new Intl.NumberFormat("pt-BR").format(syncRun?.ots_salvas ?? 0)} OTs coletadas em ${syncRun?.concluida_em
                    ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(syncRun.concluida_em)).replace(", ", " às ")
                    : "—"}.`}
                </p>
              </div>
            )}
            {!canContinue && !loading && <p className="flex items-center justify-center rounded-lg bg-muted/80 px-4 py-3 text-center text-sm text-muted-foreground sm:col-span-2">Nenhuma coleta disponível para os setores selecionados. Atualize as OTs do BMA para continuar.</p>}
          </div>
          {error && <p className="mt-5 rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm text-danger" role="alert">{error}</p>}
          <div className="mt-0 flex items-start gap-3 rounded-lg bg-info/10 px-4 py-3 text-[13px] leading-5 text-foreground">
            <Info size={18} className="mt-0.5 shrink-0 text-info" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">O que será feito</p>
              <p className="mt-1 leading-6">A atualização consulta as OTs e a mão de obra planejada dos setores selecionados. O cadastro de funcionários não será alterado. O BMA pode solicitar autenticação corporativa ou MFA.</p>
            </div>
          </div>
          </div>
        </section>

        {syncModalOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-0 backdrop-blur-sm">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="sync-progress-title"
              aria-describedby="sync-progress-message"
              className="h-dvh w-full max-w-none overflow-y-auto border-0 bg-surface text-foreground shadow-none"
            >
              <div className="h-1 bg-muted">
                <div
                  className={`h-full transition-[width] duration-700 ${syncRun?.status === "failed" || error ? "bg-danger" : syncRun?.status === "completed" ? "bg-success" : "bg-primary"}`}
                  style={{ width: `${synchronizationProgress(syncRun)}%` }}
                />
              </div>
              <div className="mx-auto flex min-h-[calc(100dvh-4px)] w-full max-w-[1100px] flex-col items-center justify-center px-5 py-6 text-center sm:px-8 sm:py-8 lg:px-12">
                <div className="relative mx-auto flex w-full max-w-[760px] flex-col items-center text-center">
                  <BrandSignature height={117} />
                  <p className="mt-4 text-xs font-semibold uppercase tracking-[0.12em] text-primary">
                    Etapa 01 · Coleta de ordens
                  </p>
                  <div className="mt-3 flex flex-col items-center gap-2 sm:flex-row sm:justify-center sm:gap-3">
                    <div className={`grid size-12 shrink-0 place-items-center rounded-full ${syncRun?.status === "failed" || error ? "bg-danger/10 text-danger" : syncRun?.status === "completed" ? "bg-success/10 text-success" : "bg-primary/10 text-primary"}`}>
                      {loading
                        ? <LoaderCircle size={25} className="animate-spin" aria-hidden="true" />
                        : syncRun?.status === "completed"
                          ? <CheckCircle2 size={25} aria-hidden="true" />
                          : <AlertCircle size={25} aria-hidden="true" />}
                    </div>
                    <div className="flex min-w-0 flex-col items-center text-center">
                    <h2 id="sync-progress-title" className="mt-1 text-xl font-semibold text-foreground">
                      {loading ? "Atualizando carteira..." : syncRun?.status === "completed" ? "Coleta concluída" : "Coleta não concluída"}
                    </h2>
                    <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${syncRun?.status === "failed" || error ? "bg-danger/10 text-danger" : syncRun?.status === "completed" ? "bg-success/10 text-success" : "bg-primary/10 text-primary"}`}>
                      {syncRun ? syncStatusLabels[syncRun.status] : loading ? "Iniciando" : "Falhou"}
                    </span>
                    </div>
                  </div>
                  {!loading && (
                    <button
                      type="button"
                      onClick={() => setSyncModalOpen(false)}
                      aria-label="Fechar acompanhamento da coleta"
                      title="Fechar"
                      className="absolute right-0 top-0 rounded-md p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <p id="sync-progress-message" role="status" aria-live="polite" className="mx-auto mt-6 w-full max-w-[760px] text-center text-sm leading-6 text-muted-foreground">
                  {error || syncRun?.erro || syncRun?.mensagem || "Preparando a coleta no BMA..."}
                </p>

                <div
                  role="progressbar"
                  aria-label="Progresso estimado da coleta"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(synchronizationProgress(syncRun))}
                  className="mx-auto mt-5 h-1.5 w-full max-w-[760px] overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-700 ${syncRun?.status === "failed" || error ? "bg-danger" : syncRun?.status === "completed" ? "bg-success" : "bg-primary"}`}
                    style={{ width: `${synchronizationProgress(syncRun)}%` }}
                  />
                </div>

                <dl className="mx-auto mt-6 grid w-full max-w-[760px] grid-cols-1 gap-4 border-t border-border pt-5 text-center sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Setores selecionados</dt>
                    <dd className="mt-1 truncate text-sm font-medium text-foreground" title={(syncRun?.setores ?? sectors).join(", ")}>
                      {(syncRun?.setores ?? sectors).join(", ") || "-"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">OTs lidas</dt>
                    <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">{syncRun?.ots_lidas ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">OTs gravadas</dt>
                    <dd className="mt-1 text-sm font-semibold tabular-nums text-foreground">{syncRun?.ots_salvas ?? 0}</dd>
                  </div>
                </dl>

                {syncRun && syncRun.pagina_atual > 0 && loading && (
                  <p className="mx-auto mt-4 w-full max-w-[760px] text-center text-xs text-muted-foreground">Página consultada: {syncRun.pagina_atual}</p>
                )}

                {!loading && (
                  <div className="mx-auto mt-8 grid w-full max-w-[760px] grid-cols-1 gap-3 border-t border-border pt-5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setSyncModalOpen(false)}
                      className="pcm-small-button min-h-14 w-full justify-center"
                    >
                      <X size={15} aria-hidden="true" /> Fechar
                    </button>
                    {canContinue && (
                      <WorkflowNavigationButton
                        type="button"
                        direction="next"
                        onClick={handleContinue}
                        label="Prosseguir"
                        className="min-h-11 w-full max-w-none justify-center"
                      />
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}