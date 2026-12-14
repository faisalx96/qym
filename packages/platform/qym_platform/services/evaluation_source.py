"""Read Python signatures without importing or executing the submission."""

from __future__ import annotations

import ast
import keyword
import symtable
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Spec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    name: str = Field(min_length=1, max_length=160)
    version_id: str = Field(min_length=1, max_length=36)
    task: str = Field(max_length=24000)
    score: str = Field(max_length=16000)
    metrics: list[Literal["exact", "contains", "token_f1", "custom"]] = Field(max_length=4)
    variables: dict[str, str | bool | int | float] = Field(max_length=30)

    @field_validator("variables")
    @classmethod
    def validate_variables(cls, value):
        for key, item in value.items():
            if not key.isidentifier() or len(key) > 80 or len(str(item)) > 1000:
                raise ValueError("Use short variable names and scalar values")
        return value


def inputs(value: Any) -> dict:
    if (
        not isinstance(value, dict)
        or not value
        or any(
            not k.isidentifier()
            or keyword.iskeyword(k)
            or k in {"config", "output", "metadata", "expected"}
            or not k.isascii()
            for k in value
        )
    ):
        return {"item": value}
    return value


class _ComprehensionScopes(ast.NodeTransformer):
    """Restore separate symbol scopes for comprehensions inlined by Python 3.12."""

    def visit_ListComp(self, node):
        self.generic_visit(node)
        return ast.GeneratorExp(elt=node.elt, generators=node.generators)

    visit_SetComp = visit_ListComp

    def visit_DictComp(self, node):
        self.generic_visit(node)
        return ast.GeneratorExp(
            elt=ast.Tuple(elts=[node.key, node.value], ctx=ast.Load()), generators=node.generators
        )


def analyze(source: str, name: str, available: list[str]) -> dict:
    try:
        filename = name + ".py"
        tree = ast.parse(source, filename)
        # Bound recursive compiler passes even for a long chain of expressions.
        stack = [(tree, 0)]
        while stack:
            node, depth = stack.pop()
            if depth > 100:
                raise ValueError("Expression too deeply nested")
            stack.extend((child, depth + 1) for child in ast.iter_child_nodes(node))
        compile(tree, filename, "exec")
        definitions = [
            n
            for n in tree.body
            if isinstance(n, (ast.AsyncFunctionDef, ast.FunctionDef)) and n.name == name
        ]
        if len(definitions) != 1:
            raise ValueError(f"Define one {name} function")
        fn = definitions[0]
        params = [a.arg for a in fn.args.args + fn.args.kwonlyargs]
        if fn.args.kwarg or fn.args.vararg or fn.args.posonlyargs:
            return {"error": "Use explicit named parameters", "line": fn.lineno}
        unknown = set(params) - set(available)
        if unknown:
            return {"error": "Unknown parameter " + ", ".join(sorted(unknown)), "line": fn.lineno}
        if any(isinstance(n, (ast.ListComp, ast.SetComp, ast.DictComp)) for n in ast.walk(fn)):
            source = ast.unparse(_ComprehensionScopes().visit(tree))
        table = next(
            x
            for x in symtable.symtable(source, filename, "exec").get_children()
            if x.get_name() == name
        )

        def reads(scope, key):
            if key not in scope.get_identifiers():
                return False
            symbol = scope.lookup(key)
            if scope is not table and not symbol.is_free():
                return False
            return symbol.is_referenced() or any(reads(c, key) for c in scope.get_children())

        return {"used": [key for key in params if reads(table, key)], "line": fn.lineno}
    except SyntaxError as exc:
        return {"error": exc.msg, "line": exc.lineno or 1}
    except (ValueError, RecursionError, OverflowError, StopIteration) as exc:
        return {"error": str(exc) or "Unsupported signature", "line": 1}


def check(spec: Spec, fields: list[str]) -> dict:
    task = analyze(spec.task, "task", [*fields, "config"])
    score = analyze(spec.score, "score", [*fields, "output", "expected", "metadata", "config"])
    unused = [k for k in fields if k not in task.get("used", [])]
    return {"task": task, "score": score, "unused": unused}
