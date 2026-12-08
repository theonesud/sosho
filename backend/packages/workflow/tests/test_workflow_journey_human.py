from pathlib import Path

from api_support import delete_created_rows
from cancel_steps import (
    cancel_records_the_run_nodes_sub_run_and_closes_the_request,
    resume_reopens_a_cancelled_run_and_asks_the_person_again,
    resume_restarts_a_run_that_ran_out_of_recovery_attempts,
)
from fastapi.testclient import TestClient
from human_scenarios import (
    reject_stops_the_run_and_marks_unstarted_nodes_not_run,
    reply_continues_the_run_and_a_rerun_asks_again,
)
from human_stop_scenarios import (
    lost_send_is_repaired_once,
    reject_cancels_the_other_pending_request,
    request_that_opens_after_a_stop_is_not_opened,
    same_reply_again_repairs_a_claimed_request,
)
from run_view_old_runs import an_old_run_draws_from_its_own_stored_names_and_counts_tokens
from run_view_scenarios import (
    a_rejected_run_names_its_stop_reason,
    a_run_waits_for_a_person_and_finishes_with_outputs_and_a_stop_reason,
    the_run_folder_routes_list_and_serve_files_and_refuse_paths_outside,
)
from sub_scenarios import (
    failures_name_the_inner_node_and_a_bad_sub_workflow_never_starts,
    nested_runs_wire_outputs_stream_events_list_and_rerun,
    reject_inside_stops_the_parent_and_cancels_other_sub_runs,
    update_available_is_reported_by_save_and_check,
)


def test_human_reply_and_reject_journey(api: TestClient) -> None:
    reply_continues_the_run_and_a_rerun_asks_again(api)
    reject_stops_the_run_and_marks_unstarted_nodes_not_run(api)
    delete_created_rows(api)


def test_human_cancel_resume_and_repair_journey(api: TestClient) -> None:
    reject_cancels_the_other_pending_request(api)
    lost_send_is_repaired_once(api)
    same_reply_again_repairs_a_claimed_request(api)
    request_that_opens_after_a_stop_is_not_opened(api)
    run_id, request = cancel_records_the_run_nodes_sub_run_and_closes_the_request(api)
    resume_reopens_a_cancelled_run_and_asks_the_person_again(api, run_id, request)
    resume_restarts_a_run_that_ran_out_of_recovery_attempts(api)
    delete_created_rows(api)


def test_sub_workflow_journey(api: TestClient) -> None:
    nested_runs_wire_outputs_stream_events_list_and_rerun(api)
    failures_name_the_inner_node_and_a_bad_sub_workflow_never_starts(api)
    reject_inside_stops_the_parent_and_cancels_other_sub_runs(api)
    update_available_is_reported_by_save_and_check(api)
    delete_created_rows(api)


def test_run_view_journey(api: TestClient, tmp_path: Path) -> None:
    run_id = a_run_waits_for_a_person_and_finishes_with_outputs_and_a_stop_reason(api)
    a_rejected_run_names_its_stop_reason(api)
    outside = tmp_path / "outside"
    outside.mkdir()
    the_run_folder_routes_list_and_serve_files_and_refuse_paths_outside(api, run_id, outside)
    an_old_run_draws_from_its_own_stored_names_and_counts_tokens(api)
    delete_created_rows(api)
