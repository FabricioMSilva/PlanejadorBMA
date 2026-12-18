import Head from "next/head";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/router";
import { CalendarSearch, Download, LoaderCircle, Search, X } from "lucide-react";
import PlanningDateInput from "@/components/PlanningDateInput";
import { obterEquipe } from "@/services/api";
import {
  downloadBmaPlannedSchedulePdf,
  getBmaPageMonitor,
  startBmaPlannedSearch,
  startBmaSelectedPlanningCheck,
  type BmaPageMonitor,
} from "@/services/pcm";

export default function BuscaBmaPage() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [sectorsText, setSectorsText] = useState("RES-TC-NF");
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [monitor, setMonitor] = useState<BmaPageMonitor | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchOrders, setSearchOrders] = useState<NonNullable<BmaPageMonitor["planned_orders"]>>([]);

  const sectors = useMemo(() => [...new Set(sectorsText.split(/[;,\s]+/).map((value) => value.trim().toUpperCase()).filter(Boolean))], [sectorsText]);

  useEffect(() => {
    if (!router.isReady) return;
    const query = router.query.setor;
    const initial = (Array.isArray(query) ? query : query ? [query] : ["RES-TC-NF"])
      .map((value) => String(value).trim().toUpperCase()).filter(Boolean);
    if (initial.length) setSectorsText(initial.join(", "));
  }, [router.isReady]);

  useEffect(() => {
    if (!router.isReady || !sectors.length) return;
    let cancelled = false;
    obterEquipe(sectors).then((team) => {
      if (cancelled) return;
      if (team?.inicio && team?.fim) {
        setInicio(team.inicio);
        setFim(team.fim);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [router.isReady, sectors.join("|")]);

  useEffect(() => {
    const monitorId = monitor?.monitor_id;
    if (!monitorId || !["starting", "monitoring"].includes(monitor.status)) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const state = await getBmaPageMonitor(monitorId);
        if (cancelled) return;
        setMonitor(state);
        if (["starting", "monitoring"].includes(state.status)) timer = window.setTimeout(() => void poll(), 1200);
        if (state.status === "completed" && state.mode === "planned_search") {
          const found = state.planned_orders ?? [];
          setSearchOrders(found);
          setBusy(false);
          setStep(2);
          setSelected(new Set(found.map((order) => `${order.siteid}:${order.wonum}`)));
        }
        if (state.status === "failed" || state.status === "stopped") setBusy(false);
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Falha ao acompanhar a busca.");
      }
    };
    void poll();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [monitor?.monitor_id, monitor?.status]);

  async function search() {
    if (!sectors.length) return setError("Informe ao menos um setor.");
    if (!inicio || !fim) return setError("Informe o início e o fim do período.");
    if (fim < inicio) return setError("O fim do período deve ser posterior ao início.");
    setBusy(true); setError(""); setMonitor(null); setSelected(new Set()); setSearchOrders([]);
    try {
      const result = await startBmaPlannedSearch(sectors, inicio, fim);
      setMonitor({ monitor_id: result.monitor_id, status: "starting", mode: "planned_search", message: "Conectando ao BMA...", fields: [], queue_total: 0, processadas: 0 });
    } catch (failure) {
      setBusy(false); setError(failure instanceof Error ? failure.message : "Não foi possível iniciar a busca.");
    }
  }

  async function generatePdf() {
    if (!selected.size) return setError("Selecione pelo menos uma OT planejada.");
    setBusy(true); setError("");
    try {
      const orders = plannedOrders
        .filter((order) => selected.has(`${order.siteid}:${order.wonum}`))
        .map((order) => ({ siteid: order.siteid, wonum: order.wonum, description: order.description }));
      const check = await startBmaSelectedPlanningCheck(sectors, orders);
      setMonitor({
        monitor_id: check.monitor_id,
        status: "starting",
        mode: "planning_check",
        message: "Verificando datas e executantes das OTs selecionadas no BMA...",
        fields: [],
        queue_total: check.total,
        processadas: 0,
      });

      let state: BmaPageMonitor;
      do {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        state = await getBmaPageMonitor(check.monitor_id);
        setMonitor(state);
        if (state.status === "failed") throw new Error(state.message || "Falha ao verificar as OTs no BMA.");
      } while (state.status === "starting" || state.status === "monitoring");

      if (state.status !== "completed") throw new Error("A verificação das OTs foi interrompida.");
      setError("");
      setMonitor((current) => current ? {
        ...current,
        status: "completed",
        message: `Verificação concluída: ${state.resultados?.length ?? 0} OT(s). Gerando PDF geral.`,
      } : current);
      await downloadBmaPlannedSchedulePdf(check.monitor_id, inicio, fim);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível verificar as OTs.");
    } finally {
      setBusy(false);
    }
  }

  const plannedOrders = searchOrders;

  return (
    <main className="mx-auto min-h-[calc(100vh-65px)] max-w-[1920px] px-4 py-6 sm:px-6">
      <Head><title>Buscar OTs planejadas no BMA | Planning &amp; Scheduling</title></Head>
      <div className="mb-5 flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary"><CalendarSearch size={20} /></span>
        <div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Fluxo reverso</p><h1 className="text-xl font-bold text-foreground">Buscar OTs planejadas no BMA</h1></div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className={`rounded-lg border p-4 ${step === 1 ? "border-primary bg-primary/5" : "border-border bg-surface"}`}>
          <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span><h2 className="font-semibold">Buscar por setor e período</h2></div>
          {step === 1 && <div className="mt-4 grid gap-3">
            <label className="text-sm"><span className="mb-1 block font-medium">Setor ou setores</span>
              <input value={sectorsText} onChange={(event) => setSectorsText(event.target.value)} placeholder="RES-TC-NF, RES-TC-NC-ELE" className="h-10 w-full rounded-md border border-border bg-background px-3" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm"><span className="mb-1 block font-medium">Início</span><PlanningDateInput value={inicio} onChange={setInicio} aria-label="Início da busca" /></label>
              <label className="text-sm"><span className="mb-1 block font-medium">Fim</span><PlanningDateInput value={fim} onChange={setFim} aria-label="Fim da busca" /></label>
            </div>
            {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}
            <button type="button" disabled={busy} onClick={() => void search()} className="pcm-primary-button mt-1 justify-center">
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Search size={16} />} {busy ? "Buscando no BMA" : "Buscar OTs planejadas"}
            </button>
            {monitor && <p className="text-sm text-muted-foreground">{monitor.message}</p>}
          </div>}
        </section>

        <section className={`rounded-lg border p-4 ${step === 2 ? "border-primary bg-primary/5" : "border-border bg-surface"}`}>
          <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span><h2 className="font-semibold">Verificar, selecionar e gerar PDF</h2></div>
          {step === 2 && <div className="mt-4">
            {error && <p role="alert" className="mb-3 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}
            {plannedOrders.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma OT planejada encontrada no período.</p> : <>
              <div className="mb-3 flex items-center justify-between"><span className="text-sm text-muted-foreground">{plannedOrders.length} OT(s) encontrada(s)</span><button type="button" onClick={() => setStep(1)} className="pcm-small-button"><X size={14} /> Nova busca</button></div>
              <div className="max-h-[52vh] overflow-auto rounded-md border border-border">
                <table className="w-full text-left text-sm"><thead className="sticky top-0 bg-surface-elevated text-xs text-muted-foreground"><tr><th className="px-3 py-2"><input type="checkbox" checked={selected.size === plannedOrders.length} onChange={(event) => setSelected(event.target.checked ? new Set(plannedOrders.map((order) => `${order.siteid}:${order.wonum}`)) : new Set())} /></th><th className="px-3 py-2">OT</th><th className="px-3 py-2">Descrição</th><th className="px-3 py-2">Início</th><th className="px-3 py-2">Fim</th><th className="px-3 py-2">Status</th></tr></thead>
                  <tbody>{plannedOrders.map((order) => {
                    const key = `${order.siteid}:${order.wonum}`;
                    return <tr key={key} className="border-t border-border"><td className="px-3 py-2"><input type="checkbox" checked={selected.has(key)} onChange={(event) => setSelected((current) => { const next = new Set(current); event.target.checked ? next.add(key) : next.delete(key); return next; })} /></td><td className="px-3 py-2 font-semibold">{order.wonum}</td><td className="max-w-md px-3 py-2">{order.description}</td><td className="px-3 py-2">{order.schedstart || "—"}</td><td className="px-3 py-2">{order.schedfinish || "—"}</td><td className="px-3 py-2">{order.status}</td></tr>;
                  })}</tbody>
                </table>
              </div>
              <button type="button" disabled={busy || !selected.size} onClick={() => void generatePdf()} className="pcm-primary-button mt-4 w-full justify-center">
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Download size={16} />} Gerar PDF geral com {selected.size} OT(s)
              </button>
            </>}
          </div>}
        </section>
      </div>
    </main>
  );
}
