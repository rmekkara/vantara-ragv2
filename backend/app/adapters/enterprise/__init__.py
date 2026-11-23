"""Typed adapters for the instructor-provided mock enterprise APIs.

Read adapters may be called by agents. Write methods are only invoked by
`app.action_layer` (enforced by convention + tests: agents never import the
write functions).
"""
