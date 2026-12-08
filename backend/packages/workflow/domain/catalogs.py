from dataclasses import dataclass


@dataclass(frozen=True)
class Catalogs:
    roles: frozenset[str]
    skills: frozenset[str]
    hidden_roles: frozenset[str] = frozenset()
