import { useEffect, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import {
  atualizarMaoDeObra, obterConferenciaNf, obterEquipePadrao,
  listarEquipesSalvas, obterSincronizacao, removerVinculoNf, salvarEquipePadrao, salvarVinculoNf,
  type ConferenciaNf, type EquipeSalva, type PlanejamentoEquipe,
} from "@/services/api";
import { formatPlannerIdentity, searchPlannerPeople, type Profissional } from "@/utils/laborPlanning";
import NfAssetConference from "@/components/NfAssetConference";

type Props = {
  setores: string[]; planejador: string; setPlanejador: (value: string) => void;
  profissionais: Profissional[];
  plan: () => PlanejamentoEquipe; valid: boolean; disabled: boolean;
  onApply: (plan: PlanejamentoEquipe, savedTeamName?: string) => void;
  onChanged: () => Promise<void>; onBusy: (busy: boolean) => void;
};
const explain = (error: unknown) => error instanceof Error ? error.message : "Falha de comunicação.";

export default function LaborPlanningTools(props: Props) {
  const { setores } = props;
  const [savedTeams, setSavedTeams] = useState<EquipeSalva[]>([]);
  const [nf, setNf] = useState<ConferenciaNf | null>(null);
  const [nfLoading, setNfLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [savedTeamName, setSavedTeamName] = useState("");
  const isNf = setores.some((sector) => sector.toUpperCase() === "RES-TC-NF");
  const disabled = busy || props.disabled;
  const plannerMatches = searchPlannerPeople(props.planejador, props.profissionais);
  const canonicalPlanner = props.profissionais.some((person) => {
    try { return formatPlannerIdentity(person) === props.planejador; } catch { return false; }
  });
  useEffect(() => {
    let cancelled = false;
    setNfLoading(isNf);
    Promise.all([
      isNf ? obterConferenciaNf(setores) : Promise.resolve(null),
      listarEquipesSalvas(setores),
    ])
      .then(([result, teams]) => {
        if (!cancelled) { setNf(result); setSavedTeams(teams); setNfLoading(false); }
      })
      .catch((reason: unknown) => { if (!cancelled) { setError(explain(reason)); setNfLoading(false); } });
    return () => { cancelled = true; };
  }, [setores, isNf]);

  function working(value: boolean) { setBusy(value); props.onBusy(value); }
  async function action(run: () => Promise<void>) {
    setError(""); setMessage(""); working(true);
    try { await run(); } catch (reason) { setError(explain(reason)); } finally { working(false); }
  }
  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await obterSincronizacao(job);
        if (cancelled) return;
        setMessage(status.mensagem);
        if (status.status === "failed") throw new Error(status.mensagem);
        if (status.status === "completed") {
          if (isNf) {
            const result = await obterConferenciaNf(setores);
            if (cancelled) return;
            setNf(result);
          }
          await props.onChanged();
          if (!cancelled) { setJob(""); working(false); }
        } else timer = setTimeout(poll, 2000);
      } catch (reason) {
        if (!cancelled) { setError(explain(reason)); setJob(""); working(false); }
      }
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
    // Polling belongs to one job; changing draft inputs must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  return <section className="mb-5 space-y-3 rounded-xl border border-border bg-surface-sunken p-4" aria-label="Gestão da mão de obra">
    {error && <div role="alert" className="flex items-start justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger"><span>{error}</span><button type="button" aria-label="Fechar erro" onClick={() => setError("")} className="grid size-6 shrink-0 place-items-center rounded hover:bg-danger/10"><X size={14} /></button></div>}
    {message && <div role="status" className="flex items-start justify-between gap-3 rounded-md border border-success/20 bg-success/5 px-3 py-2 text-sm text-success"><span className="flex items-start gap-2"><CheckCircle2 size={16} className="mt-0.5 shrink-0" />{message}</span><button type="button" aria-label="Fechar confirmação" onClick={() => setMessage("")} className="grid size-6 shrink-0 place-items-center rounded hover:bg-success/10"><X size={14} /></button></div>}
    <div className="flex flex-wrap items-end gap-3">
      <div className="relative min-w-56 flex-1 text-xs text-foreground">
        <label htmlFor="planner-identity">Planejador · nome ou matrícula</label>
        <input id="planner-identity" role="combobox" aria-label="Planejador" aria-autocomplete="list"
          aria-expanded={Boolean(props.planejador.trim() && plannerMatches.length && !canonicalPlanner)}
          aria-controls="planner-identity-options" maxLength={120} value={props.planejador} disabled={disabled}
          onChange={(event) => props.setPlanejador(event.target.value)}
          className="mt-1 block w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground" />
        {props.planejador.trim() && !canonicalPlanner && <ul id="planner-identity-options" role="listbox"
          className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-border bg-card shadow-lg">
          {plannerMatches.length ? plannerMatches.map((person) => {
            const identity = formatPlannerIdentity(person);
            return <li key={`${person.matricula}-${person.nome}`} role="option" aria-selected="false">
              <button type="button" disabled={disabled} onClick={() => props.setPlanejador(identity)}
                className="w-full px-3 py-2 text-left text-sm text-foreground hover:bg-muted">
                {identity}
              </button>
            </li>;
          }) : <li className="px-3 py-2 text-sm text-muted-foreground">Nenhum funcionário correspondente na lista carregada.</li>}
        </ul>}
      </div>
      <button type="button" disabled={disabled} className="pcm-small-button" onClick={() => {
        setError(""); setMessage(""); working(true);
        atualizarMaoDeObra(setores).then((result) => setJob(result.job_id))
          .catch((reason: unknown) => { setError(explain(reason)); working(false); });
      }}>{job ? "Atualizando BMA / SharePoint…" : "Atualizar mão de obra"}</button>
      <button type="button" disabled={disabled || !props.planejador.trim()} className="pcm-small-button" onClick={() => void action(async () => {
        const identity = props.plan().planejador ?? "";
        props.setPlanejador(identity);
        const result = await obterEquipePadrao(setores, identity);
        if (!result) throw new Error("Nenhuma equipe padrão salva para este planejador e setor.");
        props.onApply(result); setMessage("Padrão aplicado com segunda a sexta disponíveis. Revise os dias e salve o planejamento.");
      })}>Usar minha equipe padrão</button>
      <button type="button" disabled={disabled || !props.valid || !props.planejador.trim()} className="pcm-small-button" onClick={() => void action(async () => {
        const plan = props.plan();
        await salvarEquipePadrao(plan);
        props.setPlanejador(plan.planejador ?? "");
        localStorage.setItem("pcm-planejador", plan.planejador ?? "");
        setMessage("Equipe padrão salva por planejador e setor. Ao reutilizar, segunda a sexta virão marcados com 8 h/dia.");
      })}>Salvar como meu padrão</button>
    </div>
    <p className="text-xs text-muted-foreground">Identificação declarada, sem autenticação individual. A atualização consulta o BMA e, para NF, a lista de ativos do SharePoint. OTs não são sincronizadas aqui.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-56 flex-1 text-xs text-slate-300">Equipes nomeadas · compartilhadas por setor
        <select aria-label="Equipes salvas" disabled={disabled} value={savedTeamName}
          onChange={(event) => setSavedTeamName(event.target.value)}
          className="mt-1 block w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground">
          <option value="">Selecione uma equipe salva</option>
          {savedTeams.map((team) => <option key={team.nome} value={team.nome}>
            {team.nome} · {team.planejamento.executantes.length} executantes · {new Date(team.salvo_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
          </option>)}
        </select>
      </label>
      <button type="button" disabled={disabled || !savedTeamName} className="pcm-small-button" onClick={() => {
        const team = savedTeams.find((item) => item.nome === savedTeamName);
        if (team) {
          props.onApply(team.planejamento, team.nome);
          setMessage(`Equipe “${team.nome}” carregada. Revise a capacidade e aplique ao planejamento atual.`);
        }
      }}>Aplicar equipe</button>
    </div>
    {isNf && <NfAssetConference conference={nf} loading={nfLoading} disabled={disabled}
      onConfirm={(row, person) => void action(async () => {
        const updated = await salvarVinculoNf(setores, row.id, person.orgid, person.matricula);
        setNf(updated);
        if (!updated.vinculados.some((item) => item.id === row.id
          && item.orgid === person.orgid && item.matricula_bma === person.matricula)) {
          throw new Error("O vínculo foi gravado, mas não foi aplicado ao efetivo. Atualize a conferência e tente novamente.");
        }
        await props.onChanged(); setMessage(`Vínculo confirmado para ${row.nome}.`);
      })}
      onReplace={(row, person) => void action(async () => {
        const updated = await salvarVinculoNf(setores, row.id, person.orgid, person.matricula);
        setNf(updated);
        const replacement = updated.vinculados.find((item) => item.id === row.id);
        if (!replacement || replacement.orgid !== person.orgid || replacement.matricula_bma !== person.matricula) {
          throw new Error("O novo vínculo não foi aplicado. Atualize a conferência e tente novamente.");
        }
        await props.onChanged(); setMessage(`Vínculo de ${row.nome} atualizado para ${person.nome}.`);
      })} />}
  </section>;
}
