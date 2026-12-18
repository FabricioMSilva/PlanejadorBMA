import json
import unittest
from unittest.mock import patch

from services.nf_workforce import salvar_ots_ronda_conciliadas


def rest_request_for(current_item):
    calls = []

    def request(_driver, url, *, method="GET", headers=None, body=None):
        calls.append((url, method, headers or {}, body))
        if url.endswith("/_api/contextinfo"):
            return {"status": 200, "payload": {
                "d": {"GetContextWebInformation": {"FormDigestValue": "digest"}},
            }}
        if "ListItemEntityTypeFullName" in url:
            return {"status": 200, "payload": {
                "d": {"ListItemEntityTypeFullName": "SP.Data.AbrirOTRondaListItem"},
            }}
        if "/fields?" in url:
            return {"status": 200, "payload": {"value": [
                {"Title": "nOT", "InternalName": "nOT", "TypeAsString": "Text"},
                {"Title": "STATUS", "InternalName": "STATUS", "TypeAsString": "Text"},
            ]}}
        if "/items(17)" in url and method == "POST":
            values = json.loads(body)
            current_item.update({key: value for key, value in values.items() if key != "__metadata"})
            return {"status": 204, "payload": {}}
        if "/items(17)" in url:
            return {"status": 200, "payload": {"d": {
                "Id": 17, **current_item, "__metadata": {"etag": '"7"'},
            }}}
        raise AssertionError(f"Unexpected SharePoint URL: {url}")

    return request, calls


class RondaSharePointSyncTests(unittest.TestCase):
    def test_unique_match_updates_only_number_and_status_with_etag(self):
        current = {"nOT": "", "STATUS": "PENDENTE"}
        request, calls = rest_request_for(current)
        rows = [
            {"sharepoint_id": 17, "numero_ot": "RES123", "resultado": "vinculo_historico",
             "status_bma": "CLOSE", "status_sharepoint": "PENDENTE"},
            {"sharepoint_id": 18, "numero_ot": "", "resultado": "ambiguo",
             "status_bma": "CLOSE", "status_sharepoint": "PENDENTE"},
        ]

        with patch("services.nf_workforce._sharepoint_api_request", side_effect=request):
            result = salvar_ots_ronda_conciliadas(object(), rows)

        self.assertEqual(result[0]["atualizacao_sharepoint"], "atualizada")
        self.assertEqual(result[0]["status_sharepoint"], "COMP")
        self.assertEqual(result[1]["atualizacao_sharepoint"], "nao_aplicavel")
        updates = [call for call in calls if call[1] == "POST" and "/items(" in call[0]]
        self.assertEqual(len(updates), 1)
        self.assertEqual(updates[0][2]["IF-MATCH"], '"7"')
        self.assertEqual(updates[0][2]["X-HTTP-Method"], "MERGE")
        self.assertEqual(json.loads(updates[0][3]), {
            "__metadata": {"type": "SP.Data.AbrirOTRondaListItem"},
            "nOT": "RES123", "STATUS": "COMP",
        })

    def test_item_that_became_comp_is_not_overwritten(self):
        current = {"nOT": "", "STATUS": "COMP"}
        request, calls = rest_request_for(current)
        rows = [{
            "sharepoint_id": 17, "numero_ot": "RES123", "resultado": "vinculo_historico",
            "status_bma": "CLOSE", "status_sharepoint": "PENDENTE",
        }]

        with patch("services.nf_workforce._sharepoint_api_request", side_effect=request):
            result = salvar_ots_ronda_conciliadas(object(), rows)

        self.assertEqual(result[0]["atualizacao_sharepoint"], "ignorada_comp")
        self.assertFalse(any(call[1] == "POST" and "/items(" in call[0] for call in calls))

    def test_ambiguous_match_does_not_request_a_write_token(self):
        rows = [{"sharepoint_id": 17, "numero_ot": "", "resultado": "ambiguo"}]

        with patch("services.nf_workforce._sharepoint_api_request") as request:
            result = salvar_ots_ronda_conciliadas(object(), rows)

        self.assertEqual(result[0]["atualizacao_sharepoint"], "nao_aplicavel")
        request.assert_not_called()


if __name__ == "__main__":
    unittest.main()