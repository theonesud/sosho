from admin_steps import (
    delete_is_refused_while_a_run_is_waiting_then_allowed,
    delete_removes_workflow_versions_runs_and_folders,
    rename_changes_the_name_and_rejects_bad_requests,
    run_a_workflow_with_a_sub_run,
    run_list_is_newest_first_top_level_only_and_filterable,
)
from api_scenarios import (
    catalog_lists_library_roles_skills_prompts_and_tools,
    prune_removes_only_finished_ticks_older_than_one_day,
    run_streams_events_refuses_bad_input_and_reruns_a_node,
    save_conflict_problems_and_check,
    schedule_starts_a_due_run_once,
    webhook_starts_a_run_and_a_second_workflow_cannot_take_the_path,
)
from api_support import delete_created_rows, wait_finished
from code_scenarios import (
    nodes_use_exact_versions_and_braces_make_no_inputs,
    parse_does_not_save,
    save_versions_list_read_and_catalog,
)
from fastapi.testclient import TestClient
from ui_steps import (
    api_routes_need_a_session_or_token,
    session_cookie_cannot_write_without_an_allowed_origin,
    settings_read_the_engine_names_and_ignore_the_flow_names,
    ui_routes_and_a_reload_serve_the_page_and_set_the_session,
    untrusted_client_gets_no_session_cookie,
)


def test_workflow_lifecycle_journey(api: TestClient) -> None:
    save_conflict_problems_and_check(api)
    rename_changes_the_name_and_rejects_bad_requests(api)
    run_streams_events_refuses_bad_input_and_reruns_a_node(api)
    beta_run = api.get("/workflows/beta/runs").json()[0]["id"]
    stopped = delete_is_refused_while_a_run_is_waiting_then_allowed(api)
    assert wait_finished(api, stopped).run.status == "stopped"
    holder = run_a_workflow_with_a_sub_run(api)
    run_list_is_newest_first_top_level_only_and_filterable(
        api, [holder, stopped, beta_run], stopped
    )
    delete_removes_workflow_versions_runs_and_folders(api, beta_run, stopped)
    delete_created_rows(api)


def test_catalog_auth_and_settings_journey(api: TestClient) -> None:
    catalog_lists_library_roles_skills_prompts_and_tools(api)
    local = ui_routes_and_a_reload_serve_the_page_and_set_the_session(api)
    api_routes_need_a_session_or_token(api, local)
    session_cookie_cannot_write_without_an_allowed_origin(local)
    untrusted_client_gets_no_session_cookie(api)
    settings_read_the_engine_names_and_ignore_the_flow_names()
    delete_created_rows(api)


def test_code_library_journey(api: TestClient) -> None:
    parse_does_not_save(api)
    save_versions_list_read_and_catalog(api)
    nodes_use_exact_versions_and_braces_make_no_inputs(api)
    delete_created_rows(api)


def test_triggers_and_schedule_journey(api: TestClient) -> None:
    webhook_starts_a_run_and_a_second_workflow_cannot_take_the_path(api)
    schedule_starts_a_due_run_once(api)
    prune_removes_only_finished_ticks_older_than_one_day(api)
    delete_created_rows(api)
