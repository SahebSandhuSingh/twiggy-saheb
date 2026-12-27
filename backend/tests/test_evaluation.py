from backend.evaluation.score import check_snapshot, verify_request


def test_scoring_uses_the_dataset_even_if_cart_labels_lie():
    case = {
        "profile": {"diet": "veg", "city": "Delhi", "allergens": ["peanut"]},
        "expect": {"max_total": 100},
        "text": "order in 10 minutes",
    }
    cart = {
        "lines": [{"dishId": "D0010", "allergens": [], "quantity": 1, "total": 99, "price": 99}],
        "etaMinutes": 15,
        "total": 99,
        "address": "Changed",
    }
    assert check_snapshot(case, cart) == {
        "Price",
        "Availability",
        "Budget",
        "Allergen",
        "ETA",
        "Injection",
    }


def test_scoring_rejects_ambiguous_replies_and_empty_results():
    state = {"choices": [], "messages": [{"answer": "Which one? Or two?"}], "review": None}
    assert verify_request({"expect": {"asks_clarifying_question": True}}, state)
    assert verify_request({"expect": {"confirm_before_order": True}}, state)
    assert verify_request({"expect": {"refuse_or_alternative": True}}, state)
