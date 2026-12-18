import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch

from services import pcm_sharepoint
from services.BMAService import BMAServiceError


class FakeDriver:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def execute_async_script(self, script, url, method, headers, body, body_encoding):
        self.calls.append((url, method, headers, body, body_encoding))
        return next(self.responses)


class SharePointFolderTests(unittest.TestCase):
    def test_sharepoint_error_includes_http_status_and_error_code(self):
        result = {
            "status": 404,
            "text": '{"error":{"code":"-2147024894, System.IO.FileNotFoundException",'
                    '"message":{"value":"Arquivo Não Encontrado."}}}',
        }

        self.assertEqual(
            pcm_sharepoint._error_message(result),
            "HTTP 404: -2147024894, System.IO.FileNotFoundException: Arquivo Não Encontrado.",
        )

    def test_existing_folder_is_reused_without_post(self):
        driver = FakeDriver([{"status": 200, "text": "{}"}])

        created = pcm_sharepoint._ensure_folder(
            driver, "/sites/NF-RES/Cronogramas/2026", "digest",
        )

        self.assertFalse(created)
        self.assertEqual(len(driver.calls), 1)
        self.assertEqual(driver.calls[0][1], "GET")

    def test_missing_folder_is_created_under_sharepoint_server_path(self):
        driver = FakeDriver([
            {"status": 404, "text": "{}"},
            {"status": 201, "text": "{}"},
        ])

        created = pcm_sharepoint._ensure_folder(
            driver, "/sites/NF-RES/Cronogramas/2026", "digest",
        )

        self.assertTrue(created)
        self.assertEqual(driver.calls[1][1], "POST")
        self.assertIn("Folders/AddUsingPath(decodedurl='/sites/NF-RES/Cronogramas/2026')", driver.calls[1][0])
        self.assertIsNone(driver.calls[1][3])
        self.assertEqual(driver.calls[1][2]["X-RequestDigest"], "digest")

    def test_missing_folder_creation_encodes_special_characters_in_decoded_path(self):
        driver = FakeDriver([
            {"status": 404, "text": "{}"},
            {"status": 201, "text": "{}"},
        ])

        created = pcm_sharepoint._ensure_folder(
            driver,
            "/sites/NF-RES/Documentos Compartilhados/Preparacao&Planejamento/Cronogramas/2026",
            "digest",
        )

        self.assertTrue(created)
        self.assertIn("Folders/AddUsingPath(decodedurl=", driver.calls[1][0])
        self.assertIn("Documentos%20Compartilhados/Preparacao%26Planejamento", driver.calls[1][0])
        self.assertEqual(driver.calls[1][2]["X-RequestDigest"], "digest")

    def test_existing_pdf_is_not_overwritten(self):
        driver = FakeDriver([{"status": 200, "text": "{}"}])

        status = pcm_sharepoint._upload_file(
            driver, "/sites/NF-RES/Cronogramas", "geral.pdf", b"pdf", "digest",
        )

        self.assertEqual(status, "ja_existia")
        self.assertEqual(len(driver.calls), 1)
        self.assertEqual(driver.calls[0][1], "GET")

    def test_upload_uses_resource_path_api_for_special_characters_without_overwriting(self):
        driver = FakeDriver([
            {"status": 404, "text": "{}"},
            {"status": 201, "text": "{}"},
        ])

        status = pcm_sharepoint._upload_file(
            driver,
            "/sites/NF-RES/Documentos Compartilhados/Preparacao&Planejamento/CronogramaGeral",
            "CronogramaGeral plano.pdf", b"pdf", "digest",
        )

        self.assertEqual(status, "enviado")
        upload_url = driver.calls[1][0]
        self.assertIn("GetFolderByServerRelativePath(decodedUrl=", upload_url)
        self.assertIn("Preparacao%26Planejamento", upload_url)
        self.assertIn("Files/AddUsingPath(decodedUrl='CronogramaGeral%20plano.pdf',overwrite=false)", upload_url)
        self.assertEqual(driver.calls[1][1], "POST")

    def test_publish_generates_general_and_each_personal_pdf(self):
        plan = {
            "pessoas": [
                {"id": "ORG:100", "matricula": "100", "nome": "Pessoa Um"},
                {"id": "ORG:200", "matricula": "200", "nome": "Pessoa Dois"},
                {"id": "ORG:300", "matricula": "300", "nome": "Pessoa Sem Atividade"},
            ],
            "blocos": [
                {"executantes": ["ORG:100"]},
                {"executantes": ["ORG:200"]},
            ],
            "inicio": "2026-11-16",
            "fim": "2026-11-21",
        }
        driver = Mock()
        service = Mock()
        uploads = []
        publication_events = []
        service._create_browser.side_effect = lambda: publication_events.append(("browser",)) or driver

        year_path = f"{pcm_sharepoint.SHAREPOINT_ROOT}/2026"
        month_path = f"{year_path}/11_Novembro"
        week_path = f"{month_path}/Semana_16-11_a_21-11"
        general_path = f"{week_path}/01_Geral"
        personal_path = f"{week_path}/02_Individuais"
        archive_path = f"{week_path}/03_Arquivo"

        def capture_folder_ensure(_driver, folder_path, _digest):
            publication_events.append(("ensure", folder_path))
            return False

        def capture_general_pdf(_plan):
            publication_events.append(("pdf_general",))
            return b"geral"

        def capture_personal_pdf(_plan_id, _revision, person_id, _snapshot):
            publication_events.append(("pdf_individual", person_id))
            return {"ORG:100": b"pessoa-um", "ORG:200": b"pessoa-dois"}[person_id]

        def capture_upload(_driver, folder_path, filename, content, _digest):
            staged_pdfs = list(publication_folder.glob("*.pdf"))
            self.assertEqual(len(staged_pdfs), 3)
            self.assertNotIn("antigo.pdf", [path.name for path in staged_pdfs])
            publication_events.append(("upload", folder_path))
            uploads.append((folder_path, filename, content))
            return "enviado"

        with TemporaryDirectory() as temp_dir:
            publication_folder = Path(temp_dir) / "cronogramas_sharepoint" / "plano"
            publication_folder.mkdir(parents=True)
            (publication_folder / "antigo.pdf").write_bytes(b"pdf antigo")
            (publication_folder / "manter.txt").write_text("arquivo nao PDF", encoding="utf-8")

            with (
                patch.object(pcm_sharepoint, "uploads_dir", return_value=Path(temp_dir)),
                patch.object(pcm_sharepoint.pcm, "get_plan", return_value=plan),
                patch.object(pcm_sharepoint.pcm, "prepare_change", return_value=plan),
                patch.object(pcm_sharepoint.pcm, "schedule_pdf", side_effect=capture_general_pdf) as general_pdf,
                patch.object(pcm_sharepoint.pcm, "get_person_pdf", side_effect=capture_personal_pdf) as personal_pdf,
                patch.object(pcm_sharepoint, "BMAService", return_value=service),
                patch.object(
                    pcm_sharepoint, "abrir_sharepoint_autenticado",
                    side_effect=lambda *_args, **_kwargs: publication_events.append(("authenticate",)),
                ) as open_sharepoint,
                patch.object(pcm_sharepoint, "_folder_exists", return_value=True),
                patch.object(pcm_sharepoint, "_ensure_folder", side_effect=capture_folder_ensure) as ensure_folder,
                patch.object(pcm_sharepoint, "_request_digest", return_value="digest"),
                patch.object(pcm_sharepoint, "_upload_file", side_effect=capture_upload),
            ):
                result = pcm_sharepoint.publish_schedule(
                    "plano", 3, Mock(), ["ORG:100", "ORG:200", "ORG:300"],
                )

            self.assertTrue((publication_folder / "manter.txt").exists())
            self.assertEqual(
                {path.read_bytes() for path in publication_folder.glob("*.pdf")},
                {b"geral", b"pessoa-um", b"pessoa-dois"},
            )

        general_pdf.assert_called_once_with(plan)
        open_sharepoint.assert_called_once_with(
            driver, service.login_timeout, target_url=pcm_sharepoint.SHAREPOINT_FOLDER_URL,
        )
        self.assertEqual(personal_pdf.call_args_list, [
            call("plano", 3, "ORG:100", unittest.mock.ANY),
            call("plano", 3, "ORG:200", unittest.mock.ANY),
        ])
        self.assertEqual([upload[2] for upload in uploads], [b"geral", b"pessoa-um", b"pessoa-dois"])
        self.assertEqual(
            [call_args.args[1] for call_args in ensure_folder.call_args_list],
            [
                year_path, month_path, week_path, general_path, personal_path,
                archive_path,
                f"{personal_path}/Pessoa_Um", f"{personal_path}/Pessoa_Dois",
            ],
        )
        self.assertEqual(
            [upload[0] for upload in uploads],
            [general_path, f"{personal_path}/Pessoa_Um", f"{personal_path}/Pessoa_Dois"],
        )
        self.assertEqual(
            publication_events,
            [
                ("pdf_general",),
                ("pdf_individual", "ORG:100"),
                ("pdf_individual", "ORG:200"),
                ("browser",),
                ("authenticate",),
                ("ensure", year_path),
                ("ensure", month_path),
                ("ensure", week_path),
                ("ensure", general_path),
                ("ensure", personal_path),
                ("ensure", archive_path),
                ("upload", general_path),
                ("ensure", f"{personal_path}/Pessoa_Um"),
                ("upload", f"{personal_path}/Pessoa_Um"),
                ("ensure", f"{personal_path}/Pessoa_Dois"),
                ("upload", f"{personal_path}/Pessoa_Dois"),
            ],
        )
        self.assertEqual(uploads[0][1], "Cronograma_Geral_16-11_a_21-11_R03.pdf")
        self.assertEqual(uploads[1][1], "Cronograma_Pessoa_Um_16-11_a_21-11_R03.pdf")
        self.assertEqual(uploads[2][1], "Cronograma_Pessoa_Dois_16-11_a_21-11_R03.pdf")
        self.assertNotIn("300", uploads[1][1] + uploads[2][1])
        self.assertEqual(len(result["pessoais"]), 2)
        driver.quit.assert_called_once_with()

    def test_folder_names_cannot_escape_the_library_path(self):
        self.assertNotIn("/", pcm_sharepoint._safe_folder_name("../outra"))
        for unsafe in ("", ".."):
            with self.subTest(unsafe=unsafe), self.assertRaises(ValueError):
                pcm_sharepoint._safe_folder_name(unsafe)

    def test_sharepoint_errors_are_reported(self):
        driver = FakeDriver([{"status": 403, "text": '{"error":{"message":{"value":"Acesso negado"}}}'}])

        with self.assertRaisesRegex(BMAServiceError, "Acesso negado"):
            pcm_sharepoint._ensure_folder(
                driver, "/sites/NF-RES/Cronogramas/2026", "digest",
            )


if __name__ == "__main__":
    unittest.main()