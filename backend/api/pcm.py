from fastapi import APIRouter, HTTPException, Response, Query
from pydantic import BaseModel, Field
from typing import Literal

from models.database import (
    listar_funcionarios_ronda, listar_situacao_envios_bma, resumo_ronda_sharepoint, registrar_etapa_pcm,
)
from services import pcm_planning as pcm
from services.nfe_report import export_synced_report
from services.log_service import registrar_log
from services.BMAService import BMAServiceError
from services.bma_page_monitor import BmaPageMonitor
from services.ronda_analytics import ronda_activity_charts

router = APIRouter(prefix="/pcm")
page_monitor = BmaPageMonitor()


class BmaPageMonitorRequest(BaseModel):
    orders: list["BmaOrderPlanRequest"] = Field(min_length=1, max_length=100)


class PersonPdfRequest(BaseModel):
    executante: str = Field(min_length=1, max_length=100)
    snapshot: pcm.PlanChange


class PersonPdfsZipRequest(BaseModel):
    executantes: list[str] = Field(min_length=1, max_length=100)
    snapshot: pcm.PlanChange


class SharePointPublishRequest(BaseModel):
    executantes: list[str] = Field(default_factory=list, max_length=100)
    snapshot: pcm.PlanChange


class BmaPageSearchRequest(BaseModel):
    wonum: str = Field(min_length=1, max_length=32)


class BmaPlannedSearchRequest(BaseModel):
    setores: list[str] = Field(min_length=1, max_length=28)
    inicio: str = Field(min_length=10, max_length=10)
    fim: str = Field(min_length=10, max_length=10)


class BmaPlanningImportRequest(BaseModel):
    monitor_id: str = Field(min_length=1, max_length=64)


class BmaPreparationOrderRequest(BaseModel):
    siteid: str = Field(min_length=1, max_length=16)
    wonum: str = Field(min_length=1, max_length=32)
    description: str = Field(default="", max_length=4000)


class BmaPreparationCollectionRequest(BaseModel):
    orders: list[BmaPreparationOrderRequest] = Field(min_length=1, max_length=1000)


class BmaSelectedPlanningCheckRequest(BaseModel):
    setores: list[str] = Field(min_length=1, max_length=28)
    ordens: list[BmaPreparationOrderRequest] = Field(min_length=1, max_length=1000)


class RondaCreationRequest(BaseModel):
    retry_failed: bool = True
    quantidade: Literal["uma", "lote"] = "uma"


class BmaLaborAssignmentRequest(BaseModel):
    dia: str = Field(min_length=10, max_length=10)
    laborcode: str = Field(min_length=1, max_length=30)
    horas: float = Field(gt=0, le=24)


class BmaOrderPlanRequest(BaseModel):
    siteid: str = Field(min_length=1, max_length=16)
    wonum: str = Field(min_length=1, max_length=32)
    planned_start: str = Field(min_length=19, max_length=19)
    planned_finish: str = Field(min_length=19, max_length=19)
    specialty: str = Field(default="", max_length=30)
    assignments: list[BmaLaborAssignmentRequest] = Field(min_length=1, max_length=500)


def execute(operation, *args):
    try:
        return operation(*args)
    except pcm.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        registrar_log("WARNING", f"Planejamento PCM: {exc}")
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor", status_code=202)
def start_bma_page_monitor(payload: BmaPageMonitorRequest):
    try:
        return page_monitor.start([order.dict() for order in payload.orders])
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/planned-search", status_code=202)
def start_planned_search(payload: BmaPlannedSearchRequest):
    try:
        return page_monitor.start_planned_search(payload.setores, payload.inicio, payload.fim)
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor/search", status_code=202)
def start_bma_page_search(payload: BmaPageSearchRequest):
    try:
        return page_monitor.start_search(payload.wonum)
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor/open-order", status_code=202)
def open_bma_page_order(payload: BmaPageSearchRequest):
    try:
        return page_monitor.start_open_order(payload.wonum)
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor/preparation-collection", status_code=202)
def start_bma_preparation_collection(payload: BmaPreparationCollectionRequest):
    try:
        return page_monitor.start_preparation_collection([order.dict() for order in payload.orders])
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor/selected-planning-check", status_code=202)
def start_bma_selected_planning_check(payload: BmaSelectedPlanningCheckRequest):
    try:
        return page_monitor.verificar_planejamento_bma(
            payload.setores, [order.dict() for order in payload.ordens],
        )
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/bma-page-monitor/ronda-sharepoint", status_code=202)
def start_ronda_sharepoint_collection():
    try:
        return page_monitor.start_ronda_sharepoint()
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/ronda-conciliar", status_code=202)
def start_ronda_reconciliation():
    try:
        return page_monitor.start_ronda_reconciliation()
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/ronda-excel", status_code=202)
def start_ronda_excel_export():
    try:
        return page_monitor.start_ronda_excel_export()
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/ronda-criar", status_code=202)
def start_ronda_creation(payload: RondaCreationRequest):
    try:
        return page_monitor.start_ronda_creation(
            retry_failed=payload.retry_failed,
            limit=1 if payload.quantidade == "uma" else None,
        )
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/{monitor_id}/pause")
def pause_ronda_creation(monitor_id: str):
    try:
        return page_monitor.pause_ronda_creation(monitor_id)
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/bma-page-monitor/{monitor_id}/resume")
def resume_ronda_creation(monitor_id: str):
    try:
        return page_monitor.resume_ronda_creation(monitor_id)
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/bma-page-monitor/ronda-criar/atual")
def get_latest_ronda_creation():
    return page_monitor.latest("ronda_creation")


@router.get("/bma-page-monitor/ronda-dashboard")
def get_ronda_dashboard():
    return {**resumo_ronda_sharepoint(), "graficos": ronda_activity_charts()}


@router.post("/bma-page-monitor/enter-bma", status_code=202)
def start_bma_entry():
    try:
        return page_monitor.start_bma_entry()
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/bma-page-monitor/ronda-funcionarios")
def get_ronda_employees():
    return listar_funcionarios_ronda()


@router.post("/bma-page-monitor/abrir-ot", status_code=202)
def open_order_in_bma(payload: BmaPageSearchRequest):
    try:
        return page_monitor.abrir_ot_bma(payload.wonum)
    except BMAServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/planos/{plan_id}/envios-bma")
def bma_send_status(plan_id: str):
    return listar_situacao_envios_bma(plan_id)


@router.post("/bma-page-monitor/observar", status_code=202)
def observe_bma_page():
    return page_monitor.iniciar_observacao()


@router.post("/planos/{plan_id}/enviar-planejamento", status_code=202)
def send_planning_to_bma(plan_id: str):
    try:
        return page_monitor.enviar_planejamento(plan_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/planos/{plan_id}/importar-bma", status_code=202)
def import_planning_from_bma(plan_id: str):
    try:
        return page_monitor.importar_planejamento_bma(plan_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/planos/{plan_id}/importar-bma/aplicar")
def apply_bma_planning_import(plan_id: str, payload: BmaPlanningImportRequest):
    try:
        return page_monitor.aplicar_importacao_planejamento_bma(payload.monitor_id, plan_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/bma-page-monitor/{monitor_id}/cronograma.pdf")
def export_bma_planned_schedule_pdf(monitor_id: str, inicio: str = Query(""), fim: str = Query("")):
    try:
        data = page_monitor.planned_schedule_pdf(monitor_id, inicio, fim)
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return Response(
        data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="Cronograma_OTs_planejadas_{inicio}_{fim}.pdf"'},
    )


@router.get("/bma-page-monitor/{monitor_id}")
def get_bma_page_monitor(monitor_id: str):
    state = page_monitor.get(monitor_id)
    if state is None:
        raise HTTPException(status_code=404, detail="Monitor BMA não encontrado.")
    return state


@router.get("/bma-page-monitor/{monitor_id}/resultados.xlsx")
def export_bma_page_monitor_results(monitor_id: str):
    try:
        data = page_monitor.planning_results_excel(monitor_id)
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="resultados-bma-{monitor_id}.xlsx"'},
    )


@router.delete("/bma-page-monitor/{monitor_id}")
def stop_bma_page_monitor(monitor_id: str):
    state = page_monitor.stop(monitor_id)
    if state is None:
        raise HTTPException(status_code=404, detail="Monitor BMA não encontrado.")
    return state


@router.get("/planos")
def plans():
    return pcm.list_plans()


@router.post("/planos")
def create(payload: pcm.NewPlan):
    return execute(pcm.create_plan, payload.setores)


@router.post("/planos/reverso")
def create_reverse(payload: pcm.ReversePlan):
    return execute(pcm.create_reverse_plan, payload.setores, payload.inicio, payload.fim)


@router.post("/exportar")
def export(payload: pcm.ExportOrders):
    data = execute(pcm.spreadsheet, payload)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="carteira-{payload.modo}.xlsx"'})


@router.get("/planos/{plan_id}")
def get(plan_id: str):
    return execute(pcm.get_plan, plan_id)


@router.get("/exportar-nfe/{job_id}")
def export_nfe(job_id: str):
    data = execute(export_synced_report, job_id)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Planejamento NFE.xlsx"'})


@router.put("/planos/{plan_id}")
def save(plan_id: str, payload: pcm.PlanChange):
    return execute(pcm.save_plan, plan_id, payload)


@router.post("/planos/{plan_id}/ordens")
def add_orders(plan_id: str, payload: pcm.AddOrders):
    return execute(pcm.add_orders_to_plan, plan_id, payload)


@router.post("/planos/{plan_id}/ordens-selecionadas")
def add_selected_orders(plan_id: str, payload: pcm.AddOrders):
    return execute(pcm.add_selected_orders_to_plan, plan_id, payload)


@router.post("/planos/{plan_id}/atualizar-ots")
def refresh_plan_orders(plan_id: str, payload: pcm.RefreshPlanOrders):
    return execute(pcm.refresh_plan_orders, plan_id, payload)


@router.put("/planos/{plan_id}/equipe")
def update_team(plan_id: str, payload: pcm.PlanTeamChange):
    return execute(pcm.update_plan_team, plan_id, payload)


@router.delete("/planos/{plan_id}")
def delete(plan_id: str):
    return execute(pcm.delete_plan, plan_id)


@router.post("/planos/{plan_id}/sugerir")
def suggest(plan_id: str, payload: pcm.Suggestion):
    return execute(pcm.suggest, execute(pcm.get_plan, plan_id), payload)


@router.post("/planos/{plan_id}/especialidades")
def refresh_specialties(plan_id: str, payload: pcm.PlanChange):
    return execute(pcm.refresh_labor, execute(pcm.get_plan, plan_id), payload)


@router.get("/planos/{plan_id}/revisoes")
def revisions(plan_id: str):
    return execute(pcm.revisions, plan_id)


@router.get("/planos/{plan_id}/revisoes/{revision}/pdf")
def pdf(plan_id: str, revision: int, executante: str | None = None):
    data = execute(pcm.get_person_pdf, plan_id, revision, executante) if executante else execute(pcm.get_pdf, plan_id, revision)
    if pcm.get_plan(plan_id)["revisao"] == revision:
        execute(registrar_etapa_pcm, plan_id, revision, 4)
    suffix = f'-{executante.replace(":", "-")}' if executante else ""
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="cronograma-{plan_id}-r{revision}{suffix}.pdf"'})


@router.post("/planos/{plan_id}/revisoes/{revision}/pdf-individual")
def individual_pdf(plan_id: str, revision: int, payload: PersonPdfRequest):
    from datetime import date
    import re
    import unicodedata

    data = execute(pcm.get_person_pdf, plan_id, revision, payload.executante, payload.snapshot)
    plan = execute(pcm.get_plan, plan_id, revision)
    person_name = next(item["nome"] for item in plan["pessoas"] if item["id"] == payload.executante)
    normalized_name = unicodedata.normalize("NFKD", person_name).encode("ascii", "ignore").decode("ascii")
    normalized_name = re.sub(r"[^A-Za-z0-9]+", "_", normalized_name).strip("_")[:72] or "Executante"
    start = date.fromisoformat(plan["inicio"]).strftime("%d-%m-%Y")
    end = date.fromisoformat(plan["fim"]).strftime("%d-%m-%Y")
    filename = f"Cronograma_{normalized_name}_{start}_{end}.pdf"
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.post("/planos/{plan_id}/revisoes/{revision}/pdf-individual-zip")
def individual_pdfs_zip(plan_id: str, revision: int, payload: PersonPdfsZipRequest):
    data = execute(pcm.get_people_pdfs_zip, plan_id, revision, payload.executantes, payload.snapshot)
    filename = f"cronogramas-individuais-{plan_id}-r{revision}.zip"
    return Response(data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.post("/planos/{plan_id}/revisoes/{revision}/sharepoint", status_code=202)
def publish_to_sharepoint(plan_id: str, revision: int, payload: SharePointPublishRequest):
    try:
        return page_monitor.start_sharepoint_publish(
            plan_id, revision, payload.snapshot, payload.executantes,
        )
    except BMAServiceError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/planos/{plan_id}/etapas")
def planning_steps(plan_id: str):
    return execute(pcm.workflow_progress, plan_id)


@router.get("/etapas")
def initial_planning_steps(setor: list[str] = Query(default=[])):
    return execute(pcm.workflow_progress, None, setor)


@router.post("/planos/{plan_id}/revisoes/{revision}/sharepoint-publicado")
def sharepoint_published(plan_id: str, revision: int):
    execute(registrar_etapa_pcm, plan_id, revision, 6)
    return execute(pcm.workflow_progress, plan_id)
