import importlib.util
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "media_inventory", Path(__file__).resolve().parents[1] / "backend/scripts/media_inventory.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class InventoryTest(unittest.TestCase):
    def test_dry_run_preserves_every_file_and_apply_only_removes_verified_sidecars(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            media = root / "receipts"
            thumbnails = media / ".thumbnails"
            thumbnails.mkdir(parents=True)
            files = {
                "referenced": thumbnails / "retained.jpg.va-1-0.jpg",
                "orphan": thumbnails / "orphan.jpg.va-1-0.jpg",
                "temp": thumbnails / ".image-123.tmp",
                "legacy": thumbnails / "legacy.jpg.jpg",
                "source": media / "unverified.jpg",
                "was_orphan": thumbnails / "relinked.jpg.va-1-0.jpg",
            }
            for path in files.values():
                path.write_bytes(b"fixture")
            cutoff = time.time_ns() + 10**9
            with patch.object(module, "reference_names", return_value={"retained.jpg"}):
                dry_run = module.inventory(root, [], cutoff, 10, "")
                self.assertEqual(dry_run["counts"], {"referenced": 1, "orphan_variant": 2,
                    "abandoned_temp": 1, "legacy_review_only": 1, "source_review_only": 1})
                self.assertTrue(all(path.exists() for path in files.values()))
                batches = []
                cursor = ""
                while cursor is not None:
                    result = module.inventory(root, [], cutoff, 2, cursor)
                    batches.append(result["scanned"])
                    cursor = result["next_cursor"]
                self.assertEqual(batches, [2, 2, 2, 0])
            with patch.object(module, "reference_names", side_effect=[
                    {"retained.jpg"}, {"retained.jpg", "relinked.jpg"}]):
                applied = module.inventory(root, [], cutoff, 10, "", apply=True)
            self.assertEqual(applied["counts"]["removed"], 2)
            self.assertFalse(files["orphan"].exists())
            self.assertFalse(files["temp"].exists())
            self.assertTrue(all(files[name].exists() for name in ("referenced", "legacy", "source", "was_orphan")))

    def test_grace_and_existing_source_prevent_collection(self):
        with tempfile.TemporaryDirectory() as directory:
            media = Path(directory)
            thumbnails = media / ".thumbnails"
            thumbnails.mkdir()
            variant = thumbnails / "source.jpg.va-1-0.jpg"
            variant.touch()
            self.assertEqual(module.classify(variant, set(), 0), "within_grace")
            (media / "source.jpg").touch()
            self.assertEqual(module.classify(variant, set(), time.time_ns() + 10**9), "source_present")


if __name__ == "__main__":
    unittest.main()
