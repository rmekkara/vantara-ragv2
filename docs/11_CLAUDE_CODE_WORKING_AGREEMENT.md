# Claude Code Working Agreement

Use these rules while implementing.

1. Read the source-priority document before coding.
2. Do not rewrite the instructor mock API unless the adapter cannot solve the issue.
3. Keep instructor data unmodified under `provided/`.
4. Build milestone by milestone.
5. Run the app/tests after each milestone.
6. Do not create a monolithic single Python file.
7. Use typed Pydantic/TypeScript contracts.
8. Put every external dependency behind an adapter.
9. Put teammate ML/RAG work behind replaceable adapters.
10. Temporary stubs must be visibly marked `STUB` in code/logging/UI where relevant.
11. Do not hard-code final workflow outcomes.
12. Demo inputs must be changeable.
13. The same workflow graph must handle happy and exception paths.
14. Agents do not directly mutate enterprise systems.
15. All writes pass through Action Layer.
16. Revalidate approvals before writes.
17. Use idempotency for writes/retries.
18. Never report an action as completed without an API confirmation.
19. If no current valid SOP exists, stop procedural guidance.
20. Never output HV/confined-space procedural instructions.
21. Never give ML score calculation to the LLM.
22. Never give purchase threshold arithmetic to the LLM.
23. Never add PLC/machine-control capability.
24. Store secrets in environment configuration only.
25. Mask unnecessary personal names before external-model calls.
26. Use a unique workflow ID and trace ID.
27. Persist workflow state and approvals.
28. Add structured logs from the start.
29. Treat Plant 2 offline as a first-class path, not a demo hack.
30. Keep local setup simple enough for a mentor laptop.
31. Provide a reset/demo-seed command.
32. Provide README setup and run commands.
33. Declare AI coding assistant use in README if required by the course.
34. Do not claim a metric passed unless an evaluation proves it.
35. Ask a question only when a decision genuinely blocks implementation; otherwise choose the safest reversible implementation and document it.
