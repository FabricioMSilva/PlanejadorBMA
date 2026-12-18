from __future__ import annotations

import html
import re
from datetime import date, datetime
from typing import Any

from models.workforce_identity import normalizar


def _text(value: Any) -> str:
    if isinstance(value, dict):
        return _text(value.get("value", value.get("_value", value.get("Value", ""))))
    if isinstance(value, list):
        return "; ".join(_text(item) for item in value if _text(item))
    return " ".join(str(value or "").split())


def _multiline_text(value: Any) -> str:
    if isinstance(value, dict):
        return _multiline_text(value.get("value", value.get("_value", value.get("Value", ""))))
    if isinstance(value, list):
        return "\n".join(_multiline_text(item) for item in value if _multiline_text(item))
    return str(value or "")


def _key(value: Any) -> str:
    normalized = normalizar(_text(value))
    return " ".join(re.sub(r"[^A-Za-z0-9]+", " ", normalized).split()).upper()


def _registration_set(value: Any) -> frozenset[str]:
    return frozenset(
        token.upper().replace("-", "")
        for token in re.findall(r"[A-Za-z0-9-]+", _text(value))
        if token
    )


def _parse_date(value: Any) -> str:
    raw = _text(value)
    if not raw:
        return ""
    try:
        return date.fromisoformat(raw[:10]).isoformat()
    except ValueError:
        pass
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        pass
    for date_format in ("%d/%m/%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(raw, date_format).date().isoformat()
        except ValueError:
            continue
    return ""


def _parse_datetime(value: Any) -> datetime | None:
    raw = _text(value)
    if not raw:
        return None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.replace(tzinfo=None) if parsed.tzinfo else parsed


def _shift_from_actual_start(value: datetime | None, rules: dict[str, Any]) -> str:
    if value is None:
        return ""
    shifts = rules.get("turnos") if isinstance(rules, dict) else {}
    matches = []
    for code, window in (shifts.items() if isinstance(shifts, dict) else []):
        if not isinstance(window, dict):
            continue
        try:
            start = datetime.strptime(window.get("inicio", ""), "%H:%M").time()
            end = datetime.strptime(window.get("fim", ""), "%H:%M").time()
        except ValueError:
            continue
        current = value.time()
        in_window = start <= current < end if start < end else current >= start or current < end
        if in_window:
            matches.append(_key(code))
    return matches[0] if len(matches) == 1 else ""


def _date_in_text(value: str) -> str:
    match = re.search(r"\b(?:\d{2}/\d{2}/\d{2,4}|\d{4}-\d{2}-\d{2})\b", value)
    return _parse_date(match.group(0)) if match else ""


def _round_key(value: str, rules: dict[str, Any]) -> str:
    haystack = f" {_key(value)} "
    matches: dict[str, int] = {}
    rounds = rules.get("rondas") if isinstance(rules, dict) else {}
    for key, config in (rounds.items() if isinstance(rounds, dict) else []):
        if not isinstance(config, dict):
            continue
        aliases = [key, config.get("nome"), *(config.get("aliases") or [])]
        for alias in aliases:
            normalized = _key(alias)
            if normalized and f" {normalized} " in haystack:
                matches[key] = max(matches.get(key, 0), len(normalized))
    if not matches:
        return ""
    longest = max(matches.values())
    winners = [key for key, length in matches.items() if length == longest]
    return winners[0] if len(winners) == 1 else ""


def _description_metadata(value: str) -> dict[str, Any]:
    plain_text = html.unescape(re.sub(r"<[^>]*>", "\n", value))
    metadata: dict[str, Any] = {"data": "", "matriculas": frozenset(), "turno": "", "equipe": ""}
    for line in plain_text.splitlines():
        label, separator, content = line.partition(":")
        if not separator:
            continue
        normalized_label = _key(label)
        if normalized_label in {"DATA", "DATA DA EXECUCAO"}:
            metadata["data"] = _parse_date(content)
        elif normalized_label in {"MATRICULA", "MATRICULAS"}:
            metadata["matriculas"] = _registration_set(content)
        elif normalized_label == "TURNO":
            metadata["turno"] = _key(content)
        elif normalized_label == "EQUIPE":
            metadata["equipe"] = _key(content)
    return metadata


def _sharepoint_ids(description: str) -> frozenset[int]:
    match = re.search(
        r"\bN[º°]\s*(?:SP\s*)?[:#]?\s*([0-9][0-9, ]*?)(?=\s+-\s+|$)",
        description,
        re.IGNORECASE,
    )
    if not match:
        return frozenset()
    return frozenset(int(value) for value in re.findall(r"\d+", match.group(1)))


def _sharepoint_item_info(item: dict[str, Any], rules: dict[str, Any]) -> dict[str, Any]:
    raw = item.get("sharepoint_raw") if isinstance(item.get("sharepoint_raw"), dict) else {}
    try:
        item_id = int(item.get("id"))
    except (TypeError, ValueError):
        item_id = 0
    executants = item.get("executantes") if isinstance(item.get("executantes"), list) else []
    registrations = frozenset(
        registration
        for person in executants if isinstance(person, dict)
        for registration in _registration_set(person.get("matricula"))
    )
    number = _text(item.get("numero_ot") or item.get("nOT") or raw.get("nOT"))
    round_name = _text(item.get("ronda"))
    return {
        "id": item_id,
        "numero_ot": number,
        "ronda": round_name,
        "round_key": _round_key(round_name, rules),
        "data": _parse_date(item.get("data")),
        "matriculas": registrations,
        "turno": _key(item.get("turno")),
        "equipe": _key(item.get("equipe")),
        "status": _text(item.get("status")),
        "executantes": [
            _text(person.get("nome")) for person in executants if isinstance(person, dict)
        ],
    }


def _work_order_info(order: dict[str, Any], rules: dict[str, Any]) -> dict[str, Any] | None:
    description = _text(order.get("description"))
    if not re.match(r"^SITE\s*-\s*NFE\b", description, re.IGNORECASE):
        return None
    if _key(order.get("siteid")) != "RES" or _key(order.get("maintenanceshop")) != "RES TC NF":
        return None
    if _key(order.get("worktype")) != "T":
        return None
    if _key(order.get("istask")) in {"1", "TRUE", "Y"}:
        return None

    long_description = _multiline_text(order.get("description_longdescription"))
    metadata = _description_metadata(long_description)
    actual_start = _parse_datetime(order.get("actstart"))
    actual_finish = _parse_datetime(order.get("actfinish"))
    if actual_start and actual_finish and actual_finish < actual_start:
        return None
    metadata["data"] = actual_start.date().isoformat() if actual_start else metadata["data"]
    metadata["turno"] = _shift_from_actual_start(actual_start, rules) or metadata["turno"]
    metadata["data"] = metadata["data"] or _date_in_text(description)
    metadata["data"] = metadata["data"] or _parse_date(order.get("schedstart"))
    if not metadata["matriculas"]:
        labor_rows = order.get("wplabor") if isinstance(order.get("wplabor"), list) else []
        metadata["matriculas"] = frozenset(
            registration
            for row in labor_rows if isinstance(row, dict)
            for registration in _registration_set(row.get("laborcode") or row.get("personid"))
        )

    wonum = _text(order.get("wonum"))
    if not wonum:
        return None
    return {
        "wonum": wonum,
        "status": _text(order.get("status")),
        "description": description,
        "round_key": _round_key(f"{description}\n{long_description}", rules),
        "data": metadata["data"],
        "matriculas": metadata["matriculas"],
        "turno": metadata["turno"],
        "equipe": metadata["equipe"],
        "sharepoint_ids": _sharepoint_ids(description),
    }


def _signature(info: dict[str, Any]) -> tuple[Any, ...] | None:
    if not info["data"] or not info["round_key"] or not info["matriculas"]:
        return None
    return (
        info["data"], info["round_key"], info["matriculas"], info["turno"], info["equipe"],
    )


def _mismatch(item: dict[str, Any], order: dict[str, Any]) -> str:
    for key, label in (("data", "data"), ("round_key", "ronda"), ("matriculas", "matrículas")):
        if not item[key] or not order[key]:
            return f"Não foi possível validar {label} nos dois sistemas."
        if item[key] != order[key]:
            return f"A {label} não corresponde entre SharePoint e BMA."
    for key, label in (("turno", "turno"), ("equipe", "equipe")):
        if item[key] and order[key] and item[key] != order[key]:
            return f"O {label} não corresponde entre SharePoint e BMA."
    return ""


def _result_row(info: dict[str, Any]) -> dict[str, Any]:
    return {
        "sharepoint_id": info["id"],
        "ronda": info["ronda"],
        "data": info["data"],
        "numero_ot": info["numero_ot"],
        "status_sharepoint": info["status"],
        "resultado": "sem_correspondencia",
        "mensagem": "Nenhuma OT correspondente encontrada no BMA.",
        "status_bma": "",
    }


def reconciliar_ots_ronda(
    items: list[dict[str, Any]],
    orders: list[dict[str, Any]],
    rules: dict[str, Any],
) -> list[dict[str, Any]]:
    valid_items = [item for item in items if isinstance(item, dict)]
    item_info = []
    for item in valid_items:
        info = _sharepoint_item_info(item, rules)
        if _key(info["status"]) != "COMP":
            item_info.append(info)
    results = {
        info["id"]: _result_row(info)
        for info in item_info if info["id"] > 0
    }
    order_info = [
        info for order in orders if isinstance(order, dict)
        if (info := _work_order_info(order, rules)) is not None
    ]
    direct_by_id: dict[int, list[dict[str, Any]]] = {}
    by_number: dict[str, list[dict[str, Any]]] = {}
    for order in order_info:
        by_number.setdefault(order["wonum"].upper(), []).append(order)
        for sharepoint_id in order["sharepoint_ids"]:
            direct_by_id.setdefault(sharepoint_id, []).append(order)

    claimed_orders: set[str] = set()
    signatures: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for info in item_info:
        result = results.get(info["id"])
        if result is None:
            continue
        if info["numero_ot"]:
            candidates = by_number.get(info["numero_ot"].upper(), [])
            if len(candidates) == 1:
                mismatch = _mismatch(info, candidates[0])
                result.update({
                    "resultado": "conflito" if mismatch else "numero_existente",
                    "mensagem": mismatch or "Número da OT já consta na lista e foi confirmado no BMA.",
                    "status_bma": candidates[0]["status"],
                })
            elif len(candidates) > 1:
                result.update({"resultado": "ambiguo", "mensagem": "O número da OT aparece mais de uma vez no BMA."})
            else:
                result.update({"resultado": "numero_nao_encontrado", "mensagem": "O número existente não foi encontrado no BMA."})
            continue

        direct_candidates = direct_by_id.get(info["id"], [])
        if len(direct_candidates) > 1:
            result.update({"resultado": "ambiguo", "mensagem": "Mais de uma OT do BMA informa este ID SharePoint."})
            continue
        if direct_candidates:
            order = direct_candidates[0]
            claimed_orders.add(order["wonum"].upper())
            mismatch = _mismatch(info, order)
            if mismatch:
                result.update({"resultado": "conflito", "mensagem": mismatch, "status_bma": order["status"]})
            else:
                result.update({
                    "resultado": "vinculo_direto", "mensagem": "ID SharePoint, data e matrículas conferem.",
                    "numero_ot": order["wonum"], "status_bma": order["status"],
                })
            continue

        signature = _signature(info)
        if signature is None:
            result.update({
                "resultado": "bloqueado",
                "mensagem": "Data, ronda ou matrículas insuficientes para uma comparação histórica segura.",
            })
            continue
        signatures.setdefault(signature, []).append(info)

    order_groups: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for order in order_info:
        if order["sharepoint_ids"] or order["wonum"].upper() in claimed_orders:
            continue
        signature = _signature(order)
        if signature is not None:
            order_groups.setdefault(signature, []).append(order)

    for signature, matching_items in signatures.items():
        matching_orders = order_groups.get(signature, [])
        if not matching_orders:
            continue
        round_rules = rules.get("rondas", {}).get(signature[1], {})
        required_runs = round_rules.get("enviar_apos_execucao", 1) if isinstance(round_rules, dict) else 1
        try:
            required_runs = max(1, int(required_runs))
        except (TypeError, ValueError):
            required_runs = 1
        if len(matching_items) != len(matching_orders) * required_runs:
            for info in matching_items:
                results[info["id"]].update({
                    "resultado": "ambiguo",
                    "mensagem": "A quantidade de linhas e OTs não permite associação histórica única.",
                })
            continue

        ordered_items = sorted(matching_items, key=lambda info: info["id"])
        ordered_orders = sorted(matching_orders, key=lambda order: order["wonum"].upper())
        for order_index, order in enumerate(ordered_orders):
            group_start = order_index * required_runs
            for info in ordered_items[group_start:group_start + required_runs]:
                results[info["id"]].update({
                    "resultado": "vinculo_historico",
                    "mensagem": "Data, ronda, turno, equipe e matrículas conferem.",
                    "numero_ot": order["wonum"],
                    "status_bma": order["status"],
                })

    return [results[info["id"]] for info in item_info if info["id"] in results]