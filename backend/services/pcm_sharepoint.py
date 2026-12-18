"""Publish PCM schedule PDFs in the authenticated SharePoint library."""

import base64
import json
import re
from datetime import date
from pathlib import Path
from time import sleep
from urllib.parse import quote

from services import pcm_planning as pcm
from services.BMAService import BMAService, BMAServiceError
from services.nf_workforce import SITE, abrir_sharepoint_autenticado
from utils.runtime_paths import data_root, resource_root, uploads_dir

SHAREPOINT_ROOT = "/sites/NF-RES/Documentos Compartilhados/DigitalNFE/Preparacao&Planejamento/Cronogramas"
SHAREPOINT_FOLDER_URL = (
    "https://michelingroup.sharepoint.com/sites/NF-RES/Documentos%20Compartilhados/Forms/AllItems.aspx?"
    "id=%2Fsites%2FNF%2DRES%2FDocumentos%20Compartilhados%2FDigitalNFE%2FPreparacao%26Planejamento%2FCronogramas"
    "&viewid=13611405%2D72ae%2D4742%2D9cd1%2D76058eab3b71"
    "&d=wdd0a626f34c94720bc5ad9e6ee6886c8&csf=1"
    "&CID=70c59431%2Dce8f%2D4494%2Da6c1%2D696487fc7307"
    "&FolderCTID=0x012000D37A25BDF59B3448908CE041291FE5A9"
)
def _safe_folder_name(value: str) -> str:
    name = re.sub(r'["*:<>?/\\|#%{}~&]', "_", " ".join(str(value or "").split()))
    name = name.strip(" .")[:100].rstrip(" .")
    if not name or name in {".", ".."}:
        raise ValueError("Nome de pasta inválido para o SharePoint.")
    return name


def _schedule_label(value: str) -> str:
    return _safe_folder_name(value).replace(" ", "_")


def _schedule_dates(start: str, end: str) -> tuple[date, date]:
    return date.fromisoformat(str(start)[:10]), date.fromisoformat(str(end)[:10])


def _employee_emails_by_registration() -> dict[str, str]:
    relative_path = Path("database") / "data" / "funcionario.json"
    local_path = data_root() / relative_path
    reference_path = local_path if local_path.is_file() else resource_root() / relative_path
    try:
        employees = json.loads(reference_path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BMAServiceError(f"Não foi possível ler o cadastro {reference_path.name}.") from exc
    if not isinstance(employees, list):
        raise BMAServiceError(f"O cadastro {reference_path.name} está inválido.")
    return {
        str(employee.get("Matricula") or "").strip().casefold():
        str(employee.get("Email") or "").strip()
        for employee in employees
        if isinstance(employee, dict) and employee.get("Matricula")
        and employee.get("Email") and str(employee["Email"]).strip()
    }


def _odata_literal(value: str) -> str:
    return quote("'" + value.replace("'", "''") + "'", safe="/'()")


def _request(driver, url: str, method="GET", *, headers=None, body=None, body_encoding="text") -> dict:
    result = driver.execute_async_script("""
        const [url, method, headers, body, bodyEncoding] = arguments;
        const done = arguments[arguments.length - 1];
        const options = {method, credentials: "same-origin", headers};
        if (body !== null) {
          options.body = bodyEncoding === "base64"
            ? Uint8Array.from(atob(body), character => character.charCodeAt(0))
            : body;
        }
        fetch(url, options).then(async response => done({status: response.status, text: await response.text()}))
          .catch(error => done({error: String(error)}));
    """, url, method, headers or {}, body, body_encoding)
    if not isinstance(result, dict):
        raise BMAServiceError("O SharePoint retornou uma resposta inválida.")
    if result.get("error"):
        raise BMAServiceError(f"Falha na comunicação com o SharePoint: {result['error']}")
    return result


def _response_json(result: dict) -> dict:
    try:
        payload = json.loads(result.get("text") or "{}")
    except (TypeError, json.JSONDecodeError):
        payload = {}
    return payload if isinstance(payload, dict) else {}


def _error_message(result: dict) -> str:
    payload = _response_json(result)
    error = payload.get("error", {})
    code = error.get("code") if isinstance(error, dict) else None
    message = error.get("message", {}).get("value") if isinstance(error, dict) else None
    details = [f"HTTP {result.get('status')}"]
    if code:
        details.append(str(code))
    details.append(str(message or "Erro não especificado"))
    return ": ".join(details)[:500]


def _request_digest(driver) -> str:
    result = _request(
        driver, f"{SITE}/_api/contextinfo", "POST",
        headers={"Accept": "application/json;odata=verbose"}, body="",
    )
    if result.get("status") not in (200, 201):
        raise BMAServiceError(f"Não foi possível iniciar gravação no SharePoint: {_error_message(result)}")
    payload = _response_json(result)
    digest = payload.get("d", {}).get("GetContextWebInformation", {}).get("FormDigestValue")
    if not digest:
        raise BMAServiceError("O SharePoint não forneceu o token de gravação da sessão.")
    return digest


def _folder_url(server_relative_url: str) -> str:
    return f"{SITE}/_api/web/GetFolderByServerRelativePath(decodedUrl={_odata_literal(server_relative_url)})"


def _file_exists(driver, server_relative_url: str) -> bool:
    parent_path, separator, file_name = server_relative_url.rpartition("/")
    if not separator:
        return False
    result = _request(driver, _folder_url(parent_path) + "/Files?$select=Name")
    if result.get("status") == 200:
        payload = _response_json(result)
        files = payload.get("d", {}).get("results", payload.get("value", []))
        return any(file.get("Name") == file_name for file in files if isinstance(file, dict))
    if result.get("status") == 404:
        return False
    raise BMAServiceError(f"Não foi possível consultar o PDF no SharePoint: {_error_message(result)}")


def _upload_file(driver, folder_path: str, filename: str, content: bytes, digest: str) -> str:
    file_path = f"{folder_path}/{filename}"
    already_exists = _file_exists(driver, file_path)
    upload_url = f"{_folder_url(folder_path)}/Files/AddUsingPath(decodedUrl={_odata_literal(filename)},overwrite=true)"
    result = _request(
        driver, upload_url, "POST",
        headers={
            "Accept": "application/json;odata=verbose",
            "Content-Type": "application/octet-stream",
            "X-RequestDigest": digest,
        },
        body=base64.b64encode(content).decode("ascii"), body_encoding="base64",
    )
    if result.get("status") in (200, 201):
        sleep(7)
        _file_exists(driver, file_path)
        return "atualizado" if already_exists else "enviado"
    raise BMAServiceError(f"Não foi possível enviar {filename} ao SharePoint: {_error_message(result)}")


def _pdf_filename(prefix: str, start: date, end: date, revision: int) -> str:
    return f"{_schedule_label(prefix)}_{start:%d-%m}_a_{end:%d-%m}_R{revision:02d}.pdf"


def _prepare_publication_folder(plan_id: str) -> Path:
    folder = uploads_dir() / "cronogramas_sharepoint" / _safe_folder_name(plan_id)
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def publish_schedule(
    plan_id: str,
    revision: int,
    snapshot: pcm.PlanChange,
    executantes: list[str],
    progress=None,
    *,
    headless: bool = True,
) -> dict:
    plan = pcm.prepare_change(pcm.get_plan(plan_id, revision), snapshot)
    people = {str(person["id"]).strip().casefold(): person for person in plan["pessoas"]}
    requested_ids = {str(person_id).strip().casefold() for person_id in executantes}
    if not requested_ids.issubset(people):
        raise LookupError("Um ou mais executantes não pertencem a esta revisão do cronograma.")
    active_ids = {
        str(person_id).strip().casefold()
        for block in plan.get("blocos", [])
        for person_id in block.get("executantes", [])
    }
    unknown_active_ids = active_ids.difference(people)
    if unknown_active_ids:
        raise BMAServiceError("Há executantes alocados que não pertencem à lista de pessoas desta revisão.")
    all_people_requested = requested_ids == set(people)
    selected_ids = [
        person_id for person_id in people
        if person_id in active_ids and (all_people_requested or person_id in requested_ids)
    ]
    if active_ids and not selected_ids:
        raise BMAServiceError("Há executantes alocados, mas nenhum PDF individual pôde ser associado a eles.")

    publication_folder = _prepare_publication_folder(plan_id)
    start_date, end_date = _schedule_dates(plan["inicio"], plan["fim"])
    general_name = _pdf_filename("Cronograma_Geral", start_date, end_date, revision)
    general_file = publication_folder / general_name
    if progress:
        progress("generating_pdfs", "Gerando o PDF geral do cronograma.", 5, 0)
    general_file.write_bytes(pcm.schedule_pdf(plan))
    personal_filenames = []
    total_pdfs = len(selected_ids) + 1
    if progress:
        progress("generating_pdfs", "Gerando PDFs individuais.", 10, 1)
    employee_emails = _employee_emails_by_registration()
    for index, person_key in enumerate(selected_ids, start=2):
        person = people[person_key]
        person_id = person["id"]
        email = employee_emails.get(str(person.get("matricula") or "").strip().casefold())
        filename_identity = email or person["nome"]
        filename = _pdf_filename(f"Cronograma_{filename_identity}", start_date, end_date, revision)
        pdf_file = publication_folder / filename
        pdf_file.write_bytes(pcm.get_person_pdf(plan_id, revision, person_id, snapshot))
        personal_filenames.append(filename)
        if progress:
            progress("generating_pdfs", f"PDF individual gerado: {person['nome']}.", min(20, 10 + index), index)

    service = BMAService()
    driver = service._create_browser(
        page_load_strategy="eager", headless=headless, allow_interactive_auth=not headless,
    )
    try:
        driver.set_page_load_timeout(service.timeout)
        driver.set_script_timeout(service.timeout)

        def report(stage, message, *_args):
            if progress:
                progress(stage, message, 25, 0)

        report("authenticating", "Autenticando no SharePoint em segundo plano.")
        abrir_sharepoint_autenticado(
            driver, service.login_timeout, report, target_url=SHAREPOINT_FOLDER_URL,
        )

        digest = _request_digest(driver)
        general_status = _upload_file(driver, SHAREPOINT_ROOT, general_name, general_file.read_bytes(), digest)
        if progress:
            progress("uploading_pdfs", f"PDF geral {general_status}.", 65, 1)
        personal_results = []
        for index, (person_key, filename) in enumerate(zip(selected_ids, personal_filenames), start=2):
            person = people[person_key]
            pdf_file = publication_folder / filename
            status = _upload_file(driver, SHAREPOINT_ROOT, filename, pdf_file.read_bytes(), digest)
            personal_results.append({"nome": person["nome"], "status": status})
            if progress:
                progress("uploading_pdfs", f"PDF de {person['nome']} {status}.",
                         65 + int(index / total_pdfs * 30), index)

        return {
            "pasta": "Cronogramas",
            "geral": {"status": general_status, "arquivo": general_name},
            "pessoais": personal_results,
        }
    finally:
        driver.quit()