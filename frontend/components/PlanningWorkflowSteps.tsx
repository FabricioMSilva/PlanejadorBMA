import { useEffect, useState, type CSSProperties } from "react";
import { useRouter } from "next/router";
import { Calendar, Check, CircleCheck, Clock, Database, Factory, FileText, ListChecks, LockKeyhole, Send, UsersRound } from "lucide-react";
import { getWorkflowProgress, type WorkflowProgress } from "@/services/pcm";

const STEPS = [
  { label: "Coleta de Dados", description: "Consulta das ordens de trabalho.", icon: Database },
  { label: "Seleção de OTs", description: "Ordens incluídas no planejamento.", icon: ListChecks },
  { label: "Planejamento de Recursos", description: "Equipe e materiais.", icon: UsersRound },
  { label: "Montagem do Cronograma", description: "Distribuição das atividades.", icon: Calendar },
  { label: "Revisão do Planejamento", description: "Conferência dos PDFs do cronograma.", icon: FileText },
  { label: "Envio ao BMA", description: "Envio das OTs e documentos finais.", icon: Send },
];
const sameWorkflowProgress = (left: WorkflowProgress | null, right: WorkflowProgress) => left !== null
  && left.revision === right.revision
  && left.completed.length === right.completed.length
  && left.completed.every((value, index) => value === right.completed[index])
  && left.available.length === right.available.length
  && left.available.every((value, index) => value === right.available[index])
  && (left.sectors?.length ?? 0) === (right.sectors?.length ?? 0)
  && (left.sectors ?? []).every((value, index) => value === right.sectors?.[index]);

export default function PlanningWorkflowSteps({ active, onNavigate, onOpenActive, dirty = false, selectedSectors, selectionCompleted = false }: {
  active: number; onNavigate?: (step: number) => void; onOpenActive?: () => void; dirty?: boolean; selectedSectors?: string[]; selectionCompleted?: boolean;
}) {
  const router = useRouter();
  const [progress, setProgress] = useState<WorkflowProgress | null>(null);
  const id = typeof router.query.plano === "string" ? router.query.plano : "";
  const sectors = selectedSectors ?? (Array.isArray(router.query.setor) ? router.query.setor : router.query.setor ? [router.query.setor] : []);
  const scope = sectors.join(",");
  useEffect(() => {
    let cancelled = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await getWorkflowProgress(id, scope ? scope.split(",") : []);
        if (!cancelled) setProgress(current => sameWorkflowProgress(current, result) ? current : result);
      } catch {
        if (!cancelled) setProgress(current => current === null ? current : null);
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [id, scope]);
  function navigate(step: number) {
    if (onNavigate) {
      onNavigate(step);
      return;
    }
    const route = step <= 2
      ? { etapa: step, fase: undefined }
      : step === 3
        ? { etapa: 3, fase: undefined }
        : { etapa: 4, fase: step === 4 ? 3 : step === 5 ? 4 : 6 };
    void router.push({ pathname: "/planejamento", query: { ...router.query, setor: progress?.sectors ?? sectors, ...route } });
  }
  const completedSteps = STEPS.map((_, index) => {
    if (index === 1 && selectionCompleted) return true;
    const progressIndex = index === 4 ? 3 : index;
    return !!progress?.completed[progressIndex] && !(dirty && index >= 2);
  });
  const completedCount = completedSteps.filter(Boolean).length;
  const overallProgress = Math.round(completedCount / STEPS.length * 100);
  const lastCompletedStep = completedSteps.reduce((last, complete, index) => complete ? index + 1 : last, 1);
  const lineEndpoint = Math.max(1, Math.min(STEPS.length, Math.max(active, lastCompletedStep)));
  const workflowLineProgress = STEPS.length > 1 ? (lineEndpoint - 1) / (STEPS.length - 1) : 1;
  return <>
    <aside className="planning-workflow-sidebar" aria-label="Progresso do planejamento">
      <div className="workflow-sidebar-brand">
        <div className="workflow-sidebar-brand-copy">
          <Factory size={21} aria-hidden="true" />
          <span><strong>NF Digital</strong><small>Planejamento de Manutenção</small></span>
        </div>
      </div>
      <nav aria-label="Etapas do planejamento" className="workflow-navigation">
        <ol className="workflow-steps" style={{ "--workflow-line-progress": workflowLineProgress } as CSSProperties}>
          {STEPS.map(({ label, description, icon: StepIcon }, index) => {
            const step = index + 1;
            const complete = completedSteps[index];
            const available = !!progress?.available[index] && !(dirty && step > 3);
            const current = step === active;
            const completedCurrentReview = current && step === 5 && complete;
            const status = current && !completedCurrentReview ? "Em andamento" : complete ? "Concluído" : available ? "Aguardando" : "Bloqueado";
            const statusLabel = current && !completedCurrentReview ? "Atual" : complete ? "Concluída" : available ? "Pendente" : "Bloqueada";
            const stepNumber = String(step).padStart(2, "0");
            const disabled = current ? !onOpenActive : !available;
            const action = current ? onOpenActive ? " Clique para abrir o conteúdo." : " Etapa atual."
              : available ? " Clique para navegar." : " Acesso bloqueado.";
            return <li key={label} className={`workflow-step ${current ? "is-current" : ""} ${complete && !current ? "is-complete" : ""} ${!available && !current ? "is-blocked" : ""}`}>
              <button type="button" disabled={disabled}
                onClick={() => current && onOpenActive ? onOpenActive() : navigate(step)}
                aria-haspopup={current && onOpenActive ? "dialog" : undefined}
                aria-current={current ? "step" : undefined}
                aria-label={`Etapa ${stepNumber}: ${label}. ${status}.${action}`}
                title={current ? onOpenActive ? `Abrir ${label}` : `${label} (etapa atual)` : !available ? "Pré-requisitos pendentes" : label}
                className="workflow-step-button">
                <span className="workflow-marker-row">
                  <span className="workflow-circle" aria-hidden="true">
                    {complete && (!current || completedCurrentReview) ? <Check size={16} strokeWidth={3} /> : stepNumber}
                  </span>
                </span>
                <span className="workflow-step-content">
                  <span className="workflow-step-icon"><StepIcon size={32} aria-hidden="true" /></span>
                  <span className="workflow-copy">
                    <span className="workflow-title">{label}</span>
                    <span className="workflow-description">{description}</span>
                  </span>
                </span>
                <span className={`workflow-status-badge ${current && !completedCurrentReview ? "status-current" : complete ? "status-complete" : available ? "status-waiting" : "status-blocked"}`}>
                  {complete && (!current || completedCurrentReview) ? <CircleCheck size={12} aria-hidden="true" />
                    : current ? <span className="workflow-status-dot" />
                      : available ? <Clock size={12} aria-hidden="true" /> : <LockKeyhole size={12} aria-hidden="true" />}
                  <span>{statusLabel}</span>
                </span>
              </button>
            </li>;
          })}
        </ol>
      </nav>
      <div className="workflow-sidebar-progress">
        <div className="workflow-progress-label"><span>Progresso geral</span><strong>{overallProgress}%</strong></div>
        <span className="workflow-progress-track" role="progressbar" aria-label="Etapas concluídas"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={overallProgress}
          aria-valuetext={`${completedCount} de ${STEPS.length} etapas concluídas`}>
          <span style={{ width: `${overallProgress}%` }} />
        </span>
        <small>{completedCount} de {STEPS.length} etapas concluídas</small>
        <small>Etapa {String(active).padStart(2, "0")} em andamento</small>
      </div>
      <footer className="workflow-sidebar-footer">
        <Factory size={21} aria-hidden="true" />
        <span><strong>NF Digital</strong><small>Desenvolvido por Fabrício Silva · Full Stack</small></span>
      </footer>
    </aside>
    <style jsx>{`
      :global(main.pcm-workspace:has(.planning-workflow-sidebar)) {
        --workflow-sidebar-width: 232px;
        width: calc(100% - var(--workflow-sidebar-width)) !important;
        max-width: none !important;
        margin-left: var(--workflow-sidebar-width) !important;
        margin-right: 0 !important;
      }
      .planning-workflow-sidebar {
        position: fixed; z-index: 80; top: 4rem; bottom: 0; left: 0;
        display: flex; flex-direction: column; width: var(--workflow-sidebar-width, 232px);
        overflow-x: hidden; overflow-y: auto; padding: 14px 8px 12px;
        border-right: 1px solid rgb(var(--header-foreground) / 0.18);
        background: linear-gradient(180deg, rgb(var(--header)), rgb(var(--header) / 0.96));
        color: rgb(var(--header-foreground));
      }
      .workflow-sidebar-brand { display: grid; gap: 14px; padding: 4px 8px 16px; border-bottom: 1px solid rgb(var(--header-foreground) / 0.2); }
      .workflow-sidebar-brand-copy, .workflow-sidebar-footer { display: flex; align-items: center; gap: 9px; min-width: 0; color: rgb(var(--header-foreground) / 0.92); }
      .workflow-sidebar-brand-copy > svg, .workflow-sidebar-footer > svg { flex: 0 0 auto; color: rgb(var(--header-foreground)); }
      .workflow-sidebar-brand-copy span, .workflow-sidebar-footer span { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
      .workflow-sidebar-brand-copy strong, .workflow-sidebar-footer strong { font-size: 13px; line-height: 17px; }
      .workflow-sidebar-brand-copy small, .workflow-sidebar-footer small { color: rgb(var(--header-foreground) / 0.68); font-size: 9px; line-height: 12px; }
      .workflow-navigation { min-width: 0; padding: 10px 0; }
      .workflow-steps { position: relative; display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
      .workflow-steps::before { position: absolute; z-index: 0; top: 33px; bottom: 33px; left: 25px; width: 2px; border-radius: 2px; background: linear-gradient(180deg, rgb(var(--info) / 0.55), rgb(var(--header-foreground) / 0.22)); content: ""; pointer-events: none; }
      .workflow-steps::after { position: absolute; z-index: 0; top: 33px; bottom: 33px; left: 25px; width: 2px; border-radius: 2px; background: rgb(var(--accent)); box-shadow: 0 0 8px rgb(var(--accent) / 0.55); content: ""; pointer-events: none; transform: scaleY(var(--workflow-line-progress, 0)); transform-origin: top; transition: transform 700ms cubic-bezier(0.2, 0.8, 0.2, 1); }
      .workflow-step { position: relative; min-width: 0; }
      .workflow-step-button {
        position: relative; z-index: 1; display: grid; grid-template-columns: 30px minmax(0, 1fr); grid-template-rows: auto auto; align-items: start;
        width: 100%; min-height: 72px; gap: 4px 8px; padding: 8px 7px;
        border: 0; border-left: 3px solid transparent; border-radius: 7px;
        background: transparent; color: rgb(var(--header-foreground) / 0.76); text-align: left;
        cursor: pointer; transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
      }
      .workflow-step-button:disabled { cursor: not-allowed; }
      .workflow-step-button:not(:disabled):hover { background: rgb(var(--header-foreground) / 0.08); color: rgb(var(--header-foreground)); }
      .workflow-step-button:focus-visible { z-index: 2; outline: 2px solid rgb(var(--ring)); outline-offset: 2px; }
      .workflow-marker-row { grid-column: 1; grid-row: 1 / span 2; display: grid; place-items: center; align-self: start; min-width: 0; padding-top: 2px; }
      .workflow-circle { position: relative; z-index: 1; display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid rgb(var(--header-foreground) / 0.25); border-radius: 50%; background: rgb(var(--header)); color: inherit; font-size: 13px; font-weight: 750; font-variant-numeric: tabular-nums; }
      .workflow-step-content { grid-column: 2; grid-row: 1; display: flex; align-items: center; gap: 8px; min-width: 0; }
      .workflow-step-icon { display: grid; place-items: center; width: 32px; height: 32px; flex: 0 0 32px; color: rgb(var(--header-foreground) / 0.72); }
      .workflow-copy { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
      .workflow-title { display: block; color: inherit; font-size: 11px; font-weight: 600; line-height: 14px; overflow-wrap: anywhere; }
      .workflow-description { display: block; color: rgb(var(--header-foreground) / 0.56); font-size: 9px; line-height: 12px; overflow-wrap: anywhere; }
      .workflow-status-badge { grid-column: 2; grid-row: 2; display: inline-flex; align-items: center; justify-self: start; gap: 4px; max-width: 78px; margin-left: 40px; padding: 4px 6px; border-radius: 999px; font-size: 8px; font-weight: 700; line-height: 11px; white-space: nowrap; }
      .workflow-status-badge :global(svg) { flex: 0 0 auto; }
      .status-current { background: rgb(var(--info)); color: rgb(var(--primary-foreground)); }
      .status-complete { border: 1px solid rgb(var(--success) / 0.4); background: rgb(var(--surface-elevated)); color: rgb(var(--success)); }
      .status-waiting { background: rgb(var(--header-foreground) / 0.1); color: rgb(var(--header-foreground) / 0.7); }
      .status-blocked { background: rgb(var(--header-foreground) / 0.06); color: rgb(var(--header-foreground) / 0.5); }
      .workflow-status-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 2px rgb(var(--primary-foreground) / 0.14); }
      .is-current .workflow-step-button {
        border-color: rgb(var(--accent));
        background: linear-gradient(128deg, rgb(var(--action-start)) 0%, rgb(var(--action-mid)) 54%, rgb(var(--action-end)) 100%);
        color: rgb(var(--primary-foreground));
        box-shadow: 0 0 0 1px rgb(var(--accent) / 0.7), 0 0 14px rgb(var(--accent) / 0.48), 0 8px 22px rgb(var(--action-shadow) / 0.22), 0 1px 0 rgb(var(--primary-foreground) / 0.24) inset;
        text-shadow: 0 1px 1px rgb(var(--shadow-color) / 0.18);
      }
      .is-current .workflow-circle { border-color: rgb(var(--info)); background: rgb(var(--info)); color: rgb(var(--primary-foreground)); font-weight: 800; box-shadow: 0 0 0 3px rgb(var(--info) / 0.18), 0 0 12px rgb(var(--info) / 0.4); }
      .is-current .workflow-description { color: rgb(var(--primary-foreground) / 0.76); }
      .is-current .workflow-title { color: rgb(var(--primary-foreground)); font-weight: 750; }
      .is-complete .workflow-circle { border-color: rgb(var(--success)); background: rgb(var(--success)); color: rgb(var(--primary-foreground)); }
      .is-blocked .workflow-step-button { opacity: 0.64; }
      .workflow-sidebar-progress { display: grid; gap: 8px; margin-top: auto; padding: 14px 7px 12px; border-top: 1px solid rgb(var(--header-foreground) / 0.18); }
      .workflow-progress-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: rgb(var(--header-foreground) / 0.7); font-size: 10px; line-height: 14px; }
      .workflow-progress-label strong { color: rgb(var(--header-foreground)); font-size: 13px; font-variant-numeric: tabular-nums; }
      .workflow-progress-track { display: block; width: 100%; height: 5px; overflow: hidden; border-radius: 999px; background: rgb(var(--header-foreground) / 0.16); }
      .workflow-progress-track > span { display: block; height: 100%; border-radius: inherit; background: rgb(var(--accent)); transition: width 320ms ease-out; }
      .workflow-sidebar-progress small { color: rgb(var(--header-foreground) / 0.58); font-size: 9px; }
      .workflow-sidebar-footer { align-items: flex-start; padding: 12px 7px 2px; border-top: 1px solid rgb(var(--header-foreground) / 0.18); }
      .workflow-sidebar-footer strong { font-size: 12px; }
      .workflow-sidebar-footer small { max-width: 145px; }
      @media (max-width: 760px) {
        :global(main.pcm-workspace:has(.planning-workflow-sidebar)) { --workflow-sidebar-width: 68px; }
        .workflow-steps::before { left: 22px; }
        .workflow-steps::after { left: 22px; }
        .planning-workflow-sidebar { padding: 10px 5px 8px; }
        .workflow-status-badge { position: absolute; top: 3px; right: 3px; width: 12px; height: 12px; justify-content: center; overflow: hidden; padding: 0; font-size: 0; }
        .workflow-status-badge :global(svg) { width: 10px; height: 10px; }
        .workflow-sidebar-brand-copy { justify-content: center; }
        .workflow-sidebar-brand-copy span, .workflow-step-content, .workflow-sidebar-footer span,
        .workflow-sidebar-progress > small { display: none; }
        .workflow-step-button { grid-template-columns: minmax(0, 1fr); justify-items: center; min-height: 54px; padding: 7px 3px; }
        .workflow-circle { width: 34px; height: 34px; font-size: 11px; }
        .workflow-sidebar-progress { gap: 6px; padding: 12px 1px 10px; }
        .workflow-progress-label { flex-direction: column; gap: 2px; font-size: 8px; }
        .workflow-progress-label > span { display: none; }
        .workflow-sidebar-footer { justify-content: center; padding: 12px 0 2px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .workflow-step-button, .workflow-progress-track > span { transition: none; }
        .workflow-steps::after { transition: none; }
      }
    `}</style>
  </>;
}