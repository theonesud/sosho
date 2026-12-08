from pathlib import Path

import steps_agent as agent
import steps_capabilities as caps
import steps_check as check
import steps_code as code
import steps_code_parse as parse
import steps_derive as derive
import steps_functions as functions
import steps_names as names
import steps_routing as routing
import steps_schedule as schedule
import steps_seed as seed
import steps_upgrade_human as upgrade_human
import steps_values as values
from capability_support import host

from backend.packages.workflow.host.settings import HostSettings

__all__ = ["host"]


def sub(parent: Path, name: str) -> Path:
    folder = parent / name
    folder.mkdir()
    return folder


def test_agent_contract_journey(tmp_path: Path) -> None:
    agent.step_prompts_fill_placeholders_in_both_prompts_and_refuse_an_empty_user_prompt()
    agent.step_decision_request_carries_a_strict_json_schema_for_the_output_fields()
    agent.step_parse_outputs_reads_json_fenced_json_and_free_text()
    agent.step_direct_reader_gives_text_and_usage_and_refuses_an_unknown_shape()
    agent.step_tool_catalog_text_parses_and_an_empty_catalog_is_an_empty_list()
    agent.step_tool_catalog_start_up_run_names_the_local_uncensored_role(sub(tmp_path, "catalog"))
    agent.step_pi_argv_selects_role_skills_tools_prompts_and_extensions(sub(tmp_path, "argv"))
    agent.step_tool_and_skill_nodes_with_fields_run_a_free_turn_then_a_forced_final_turn(
        sub(tmp_path, "turns")
    )
    agent.step_work_folder_is_one_folder_for_each_run_and_stays_inside_the_runs_folder(
        sub(tmp_path, "folders")
    )
    agent.step_role_gate_runs_at_most_the_role_concurrency_at_one_time()
    agent.step_pi_stream_turns_the_golden_stream_into_progress_events_usage_and_text()
    agent.step_stream_events_save_to_the_store_with_the_node_status_event_shape(
        sub(tmp_path, "store")
    )
    agent.step_stream_text_keeps_only_the_latest_message_and_step_lines_are_cut()


def test_types_checks_and_functions_journey() -> None:
    values.step_value_type_checks_values_and_builds_schema()
    values.step_value_problems_name_the_path_and_types_compare_exactly()
    values.step_invalid_type_definitions_are_refused()
    names.step_data_name_turns_a_title_into_an_identifier()
    names.step_the_agent_and_the_end_take_the_name_of_the_source()
    names.step_a_wire_into_an_open_node_cannot_rename_data()
    names.step_node_names_are_unique()
    names.step_wired_inputs_that_no_prompt_names_are_appended_to_the_user_prompt()
    names.step_upgrade_renames_answer_and_downstream_references()
    names.step_upgrade_of_schema_one_with_answer_and_scan_results_is_clean()
    names.step_rename_node_rewrites_every_downstream_reference()
    upgrade_human.step_schema_five_drops_reject_and_turns_prefill_into_review_data()
    check.step_every_problem_code_is_covered()
    check.step_upgrade_chains_schema_one_to_schema_three_and_keeps_schema_three()
    check.step_check_reports_each_problem_code()
    check.step_placeholders_create_one_text_input_each_and_follow_fixed_text()
    check.step_human_node_ports_workflow_node_ports_and_conflicts()
    check.step_parse_workflow_turns_bad_data_into_problems()
    check.step_problems_carry_field_severity_and_the_derived_ports()
    check.step_value_source_names_the_four_input_states()
    schedule.step_a_schedule_structure_becomes_a_cron_text_and_a_time_zone()
    schedule.step_a_schedule_is_due_in_its_own_time_zone()
    schedule.step_croniter_validates_the_cron_text()
    schedule.step_a_scheduled_workflow_needs_a_default_for_each_start_input()
    schedule.step_upgrade_turns_a_schema_three_schedule_into_a_structure_with_defaults()
    schedule.step_a_webhook_without_a_path_uses_the_workflow_id_and_conflicts_on_it()
    derive.step_derive_ports_matches_every_golden_case()
    functions.step_make_list_signature_and_values()
    functions.step_function_settings_come_from_the_wire_types()
    functions.step_make_list_grows_by_wiring_and_skips_the_free_slot()
    functions.step_join_list_uses_the_separator_and_a_newline_by_default()
    functions.step_convert_type_pairs_and_refused_pair()
    functions.step_render_fills_names_and_chained_fixed_values()
    functions.step_node_value_checks_name_the_node_and_port()
    functions.step_start_run_refuses_problems_and_bad_inputs()


def test_capability_contracts_journey(host: HostSettings, tmp_path: Path) -> None:
    caps.step_each_item_has_the_typed_signature_and_a_settings_schema()
    caps.step_bad_settings_give_problems_and_bookmarks_need_no_query()
    caps.step_every_capability_item_is_in_the_library()
    caps.step_youtube_url_forms()
    caps.step_github_repo_forms()
    caps.step_x_targets()
    caps.step_path_safety_refuses_escapes(sub(tmp_path, "paths"))
    caps.step_write_then_read_in_the_run_folder_and_refusals(host)
    caps.step_youtube_errors_map_to_clear_reasons(host)
    caps.step_github_replies_map_to_the_repo_and_to_clear_errors()
    caps.step_x_harvest_text_maps_to_posts_or_to_the_login_error()
    caps.step_embed_reads_the_reply_and_refuses_bad_input(host)


def test_code_parse_and_runner_journey() -> None:
    parse.step_parser_maps_every_type_and_nests()
    parse.step_parser_other_return_is_one_result_output()
    parse.step_parser_default_makes_an_input_optional_with_that_default()
    parse.step_parser_allows_private_helpers_and_typed_dict_classes()
    parse.step_parser_refuses_with_a_clear_problem()
    parse.step_parser_reports_every_problem_of_several_parameters()
    code.step_runner_returns_json_and_keeps_prints_out_of_the_reply()
    code.step_runner_reports_the_last_traceback_line_of_an_exception()
    code.step_runner_refuses_a_result_that_is_not_json()
    code.step_docker_argv_is_exact()


def test_routing_and_guards_journey(tmp_path: Path) -> None:
    routing.agent_nodes_use_the_host_queue_and_start_end_convert_nodes_use_none()
    routing.code_nodes_and_capability_items_use_the_host_queue()
    routing.agent_node_fails_clearly_outside_the_host_worker(sub(tmp_path, "agent"))
    routing.code_node_refuses_to_run_outside_the_host_worker(tmp_path)
    routing.file_write_refuses_outside_the_host_worker()
    routing.engine_refuses_a_code_item_and_a_host_only_library_item_with_exact_messages()
    routing.enqueue_refuses_an_unregistered_queue_and_runs_on_the_registered_queue(tmp_path)


def test_seed_and_versions_journey(tmp_path: Path) -> None:
    seed.step_every_seed_file_is_loaded_and_passes_the_check()
    seed.step_seed_creates_missing_workflows_once_keeps_existing_ones_and_deletes(
        sub(tmp_path, "seeded")
    )
    seed.step_seed_refuses_a_file_whose_id_differs_from_its_name(sub(tmp_path, "mismatch"))
