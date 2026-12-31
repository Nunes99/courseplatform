"""Regras de inscrição, prazo e preço ao guardar uma edição/turma."""

import unittest
from datetime import datetime, timezone
from decimal import Decimal

from backend.courseplatform.contracts import ApiError
from backend.courseplatform.domains.enrollments import normalize_offering_enrollment_rules


def rules(existing=None, **payload):
    return normalize_offering_enrollment_rules(payload, existing)


class OfferingEnrollmentRulesTests(unittest.TestCase):
    def assert_code(self, code, **payload):
        with self.assertRaises(ApiError) as raised:
            rules(**payload)
        self.assertEqual(code, raised.exception.code)

    def test_client_without_the_new_fields_keeps_saved_rules(self):
        saved = {
            "enrollment_policy": "EXTERNAL", "public_visible": True,
            "enrollment_opens_at": datetime(2027, 1, 1, tzinfo=timezone.utc), "enrollment_closes_at": None,
            "external_enrollment_url": "https://exemplo.test/curso", "price_kind": "PAID",
            "price_amount": Decimal("2500.00"), "price_currency": "MZN",
        }
        self.assertEqual(saved, rules(saved, name="Turma"))
        self.assertFalse(rules()["public_visible"])

    def test_changing_kind_clears_values_that_no_longer_apply(self):
        saved = {"enrollment_policy": "EXTERNAL", "external_enrollment_url": "https://exemplo.test",
                 "price_kind": "PAID", "price_amount": Decimal("10"), "price_currency": "MZN"}
        changed = rules(saved, enrollmentPolicy="OPEN", priceKind="FREE")
        self.assertEqual([None, None, None], [changed[key] for key in (
            "external_enrollment_url", "price_amount", "price_currency")])

    def test_agreed_limits_are_refused_with_a_clear_code(self):
        self.assert_code("ENROLLMENT_POLICY_NOT_AVAILABLE", enrollmentPolicy="APPLICATION")
        self.assert_code("INVALID_ENROLLMENT_POLICY", enrollmentPolicy="LOTTERY")
        for price in ({"priceKind": "PAID", "priceAmount": 100}, {"priceKind": "ON_REQUEST"}, {}):
            self.assert_code("OPEN_ENROLLMENT_REQUIRES_FREE", enrollmentPolicy="OPEN", **price)
        self.assert_code("OFFERING_NOT_READY_FOR_PUBLIC", publicVisible=True, enrollmentPolicy="INVITE_ONLY")
        self.assert_code("OFFERING_NOT_READY_FOR_PUBLIC", publicVisible=True, priceKind="FREE")

    def test_price(self):
        self.assertEqual(Decimal("2500.50"), rules(priceKind="PAID", priceAmount="2 500,50")["price_amount"])
        self.assertEqual("MZN", rules(priceKind="PAID", priceAmount=1)["price_currency"])
        for amount in ("", None, 0, -1, "NaN", "Infinity", "abc", "1.005", "10000000000"):
            with self.subTest(amount):
                self.assert_code("INVALID_OFFERING_PRICE", priceKind="PAID", priceAmount=amount)
        self.assert_code("INVALID_OFFERING_PRICE", priceKind="PAID", priceAmount=1, priceCurrency="M1")

    def test_window_is_read_in_maputo_time(self):
        saved = rules(enrollmentOpensAt="2027-01-10T08:00", enrollmentClosesAt="2027-01-10T08:00:00Z")
        self.assertEqual(datetime(2027, 1, 10, 6, tzinfo=timezone.utc), saved["enrollment_opens_at"])
        self.assert_code("INVALID_ENROLLMENT_WINDOW", enrollmentOpensAt="ontem")
        self.assert_code("INVALID_ENROLLMENT_WINDOW", enrollmentOpensAt="2027-01-10", enrollmentClosesAt="2027-01-10")

    def test_external_address_must_be_plain_https(self):
        url = "https://inscricoes.exemplo.test:8443/curso?id=1"
        self.assertEqual(url, rules(enrollmentPolicy="EXTERNAL", externalEnrollmentUrl=url)["external_enrollment_url"])
        for bad in ("", None, "http://exemplo.test", "javascript:alert(1)", "https://", "https:///curso",
                    "https://banco.test@outro.test", "https://a b.test", "https://a.test\\@b.test",
                    "https://a.test:porta", "https://[a", "https://a.test/" + "x" * 2048):
            with self.subTest(bad):
                self.assert_code("INVALID_EXTERNAL_ENROLLMENT_URL", enrollmentPolicy="EXTERNAL", externalEnrollmentUrl=bad)


if __name__ == "__main__":
    unittest.main()
