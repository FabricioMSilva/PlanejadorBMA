import unittest

from services.ronda_reconciliation import reconciliar_ots_ronda


RULES = {
    "turnos": {
        "A": {"inicio": "00:00", "fim": "08:00"},
        "B": {"inicio": "08:00", "fim": "16:00"},
        "C": {"inicio": "16:00", "fim": "00:00"},
    },
    "rondas": {
        "analise_quimica": {
            "nome": "Analise quimica",
            "aliases": ["Analise quimica NF"],
            "enviar_apos_execucao": 1,
        },
        "tanques_operacionais": {
            "nome": "Ronda dos tanques operacionais",
            "aliases": ["Tanques operacionais"],
            "enviar_apos_execucao": 2,
        },
    },
}


def sharepoint_item(item_id, *, ronda="Analise quimica", registrations=("E1",), number=""):
    return {
        "id": item_id,
        "numero_ot": number,
        "ronda": ronda,
        "status": "Pendente",
        "data": "2026-11-04T00:00:00Z",
        "turno": "A",
        "equipe": "NFE",
        "executantes": [
            {"nome": f"Pessoa {registration}", "matricula": registration}
            for registration in registrations
        ],
        "sharepoint_raw": {"nOT": number, "Status": "Pendente"},
    }


def bma_order(number, *, description="SITE-NFE-Analise quimica", registrations=("E1",), status="COMP"):
    labor = ", ".join(registrations)
    return {
        "wonum": number,
        "siteid": "RES",
        "maintenanceshop": "RES-TC-NF",
        "worktype": "T",
        "status": status,
        "istask": False,
        "description": description,
        "description_longdescription": (
            "ANALISE QUIMICA NF\nData : 04/11/2026\nTurno : A\n"
            f"Equipe : NFE\nMatrícula : {labor}"
        ),
    }


class RondaReconciliationTests(unittest.TestCase):
    def test_sharepoint_comp_rows_are_ignored(self):
        item = sharepoint_item(17)
        item["status"] = "COMP"

        result = reconciliar_ots_ronda([item], [bma_order("RES123")], RULES)

        self.assertEqual(result, [])

    def test_new_work_order_links_by_sharepoint_id_and_validates_workers_and_date(self):
        item = sharepoint_item(17)
        order = bma_order(
            "RES123",
            description="SITE - NFE - Nº 17 - ANÁLISE QUÍMICA - 04/11/26",
        )

        result = reconciliar_ots_ronda([item], [order], RULES)

        self.assertEqual(result[0]["resultado"], "vinculo_direto")
        self.assertEqual(result[0]["numero_ot"], "RES123")

    def test_legacy_work_order_links_only_when_date_round_and_labor_match(self):
        item = sharepoint_item(17, registrations=("E1", "E2"))
        order = bma_order("RES123", registrations=("E2", "E1"))

        result = reconciliar_ots_ronda([item], [order], RULES)

        self.assertEqual(result[0]["resultado"], "vinculo_historico")
        self.assertEqual(result[0]["numero_ot"], "RES123")

    def test_actual_execution_dates_and_shift_override_planned_description_values(self):
        item = sharepoint_item(17)
        item["turno"] = "B"
        order = bma_order("RES123")
        order["actstart"] = "2026-11-04T15:10:00-03:00"
        order["actfinish"] = "2026-11-04T22:00:00-03:00"
        order["description_longdescription"] = (
            "ANALISE QUIMICA NF\nData : 05/11/2026\nTurno : A\n"
            "Equipe : NFE\nMatrícula : E1"
        )

        result = reconciliar_ots_ronda([item], [order], RULES)

        self.assertEqual(result[0]["resultado"], "vinculo_historico")
        self.assertEqual(result[0]["numero_ot"], "RES123")

    def test_legacy_duplicate_candidates_are_not_linked(self):
        item = sharepoint_item(17)
        orders = [bma_order("RES123"), bma_order("RES124")]

        result = reconciliar_ots_ronda([item], orders, RULES)

        self.assertEqual(result[0]["resultado"], "ambiguo")
        self.assertEqual(result[0]["numero_ot"], "")

    def test_historical_round_group_links_two_sharepoint_rows_to_one_work_order(self):
        items = [
            sharepoint_item(17, ronda="Ronda dos tanques operacionais"),
            sharepoint_item(18, ronda="Ronda dos tanques operacionais"),
        ]
        order = bma_order(
            "RES123",
            description="SITE-NFE-Ronda dos tanques operacionais",
        )
        order["description_longdescription"] = (
            "RONDA DOS TANQUES OPERACIONAIS\nData : 04/11/2026\nTurno : A\n"
            "Equipe : NFE\nMatrícula : E1"
        )

        result = reconciliar_ots_ronda(items, [order], RULES)

        self.assertEqual([row["resultado"] for row in result], ["vinculo_historico", "vinculo_historico"])
        self.assertEqual([row["numero_ot"] for row in result], ["RES123", "RES123"])

    def test_direct_id_match_with_different_worker_is_blocked_as_conflict(self):
        item = sharepoint_item(17)
        order = bma_order(
            "RES123",
            description="SITE - NFE - Nº 17 - ANÁLISE QUÍMICA - 04/11/26",
            registrations=("E2",),
        )

        result = reconciliar_ots_ronda([item], [order], RULES)

        self.assertEqual(result[0]["resultado"], "conflito")
        self.assertEqual(result[0]["numero_ot"], "")


if __name__ == "__main__":
    unittest.main()