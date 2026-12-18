import os
import time
from databricks.sdk import WorkspaceClient


WORKORDER_ACTIVE_TABLE = "prd_common_domain.20_manufacturing__maintenance__workorder.workorder_active_b4t"
WORKORDER_TABLE = "prd_common_domain.20_manufacturing__maintenance__workorder.workorder_b4t"
WAREHOUSE_ID = os.getenv("DATABRICKS_WAREHOUSE_ID", "407a4f099a46baa4")
PROFILE = os.getenv("DATABRICKS_PROFILE", "bma-intranet")
HOST = os.getenv("DATABRICKS_HOST", "https://adb-820472050061836.16.azuredatabricks.net")
CLIENT_ID = os.getenv("DATABRICKS_CLIENT_ID", "")
CLIENT_SECRET = os.getenv("DATABRICKS_CLIENT_SECRET", "")
_CACHE: dict[tuple, tuple[float, list[dict]]] = {}
CACHE_SECONDS = int(os.getenv("DATABRICKS_CACHE_SECONDS", "120"))


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def databricks_status() -> dict:
    if CLIENT_ID and CLIENT_SECRET:
        return {"configured": True, "mode": "service_principal", "host": HOST, "warehouse_id": WAREHOUSE_ID}
    if os.getenv("BMA_DESKTOP") != "1" and PROFILE:
        return {"configured": True, "mode": "development_profile", "host": HOST, "warehouse_id": WAREHOUSE_ID}
    return {"configured": False, "mode": "not_configured", "host": HOST, "warehouse_id": WAREHOUSE_ID}


def _execute(statement: str) -> list[dict]:
    status = databricks_status()
    if not status["configured"]:
        raise RuntimeError("Databricks não configurado. Configure o service principal compartilhado.")
    if status["mode"] == "service_principal":
        client = WorkspaceClient(host=HOST, client_id=CLIENT_ID, client_secret=CLIENT_SECRET)
    else:
        client = WorkspaceClient(profile=PROFILE)
    response = client.statement_execution.execute_statement(
        warehouse_id=WAREHOUSE_ID,
        statement=statement,
        wait_timeout="30s",
    )
    if not response.result:
        return []
    manifest = response.manifest
    schema = manifest.schema if manifest and manifest.schema else None
    columns = [column.name for column in (schema.columns if schema else [])]
    return [dict(zip(columns, row)) for row in (response.result.data_array or [])]


def _cell(row: dict, name: str):
    value = row.get(name)
    return "" if value is None else str(value)


def _record(row: dict) -> dict:
    return {
        "wonum": _cell(row, "Wonum"),
        "siteid": _cell(row, "Site_BMA") or "RES",
        "status": _cell(row, "Status"),
        "maintenanceshop": _cell(row, "Maintenanceshop"),
        "worktype": _cell(row, "Worktype"),
        "description": _cell(row, "Description"),
        "description_longdescription": _cell(row, "Longdescription"),
        "fnlconstraint": _cell(row, "Finish_No_Later_Than"),
        "targcompdate": _cell(row, "Target_Complete_Date"),
        "targstartdate": _cell(row, "Target_Start_Date"),
        "sneconstraint": _cell(row, "Start_No_Earlier"),
        "schedstart": _cell(row, "Scheduled_Start_Date"),
        "schedfinish": _cell(row, "Scheduled_Finish_Date"),
        "estdur": _cell(row, "Estimated_Workload"),
        "estlabhrs": _cell(row, "Estimated_Labor_Hours"),
        "lead": _cell(row, "Labor_Code") or _cell(row, "Planner") or _cell(row, "Reported_By"),
        "labor": _cell(row, "Labor_Code"),
        "assetnum": _cell(row, "Assetnum"),
        "location": _cell(row, "Location"),
        "dados": row,
    }


def listar_ordens_databricks(setores: list[str], status: list[str] | None = None, worktypes: list[str] | None = None) -> list[dict]:
    selected = sorted({sector.strip().upper() for sector in setores if sector.strip()})
    if not selected:
        return []
    cache_key = (tuple(selected), tuple(sorted(status or [])), tuple(sorted(worktypes or [])))
    cached = _CACHE.get(cache_key)
    if cached and time.time() - cached[0] < CACHE_SECONDS:
        return cached[1]
    sector_sql = ",".join(_literal(sector) for sector in selected)
    status_sql = ""
    if status:
        statuses = sorted({item.strip().upper() for item in status if item.strip()})
        if statuses:
            status_sql = f" AND UPPER(Status) IN ({','.join(_literal(item) for item in statuses)})"
    worktype_sql = ""
    if worktypes:
        types = sorted({item.strip().upper() for item in worktypes if item.strip()})
        if types:
            worktype_sql = f" AND UPPER(Worktype) IN ({','.join(_literal(item) for item in types)})"

    active_rows = _execute(
        f"SELECT * FROM {WORKORDER_ACTIVE_TABLE} WHERE UPPER(Maintenanceshop) IN ({sector_sql}){status_sql}{worktype_sql}"
    )
    merged = {_cell(row, "Wonum"): row for row in active_rows}

    missing_sectors = ",".join(_literal(sector) for sector in selected)
    full_rows = _execute(
        f"SELECT * FROM {WORKORDER_TABLE} WHERE UPPER(Maintenanceshop) IN ({missing_sectors}){status_sql}{worktype_sql} LIMIT 5000"
    )
    for row in full_rows:
        wonum = _cell(row, "Wonum")
        if wonum and wonum not in merged:
            merged[wonum] = row

    records = [_record(row) for row in merged.values()]
    _CACHE[cache_key] = (time.time(), records)
    return records
