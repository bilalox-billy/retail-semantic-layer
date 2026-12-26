from __future__ import annotations

import re
import sys
from datetime import (
    date,
    datetime,
    time
)
from decimal import Decimal
from enum import Enum
from typing import (
    Any,
    ClassVar,
    Literal,
    Optional,
    Union
)

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    SerializationInfo,
    SerializerFunctionWrapHandler,
    field_validator,
    model_serializer
)


metamodel_version = "1.12.0"
version = "0.1.0"


class ConfiguredBaseModel(BaseModel):
    model_config = ConfigDict(
        serialize_by_alias = True,
        validate_by_name = True,
        validate_assignment = True,
        validate_default = True,
        extra = "forbid",
        arbitrary_types_allowed = True,
        use_enum_values = True,
        strict = False,
    )





class LinkMLMeta(RootModel):
    root: dict[str, Any] = {}
    model_config = ConfigDict(frozen=True)

    def __getattr__(self, key:str):
        return getattr(self.root, key)

    def __getitem__(self, key:str):
        return self.root[key]

    def __setitem__(self, key:str, value):
        self.root[key] = value

    def __contains__(self, key:str) -> bool:
        return key in self.root


linkml_meta = LinkMLMeta({'default_prefix': 'sl',
     'default_range': 'string',
     'description': 'A LinkML schema that describes metric definitions themselves. '
                    'Files written against it (for example '
                    'semantic/retail_metrics.yaml) are validated like any other '
                    'data, and then compiled to SQL by sl/compiler.py.',
     'id': 'https://example.org/semantic-layer',
     'imports': ['linkml:types'],
     'license': 'https://creativecommons.org/publicdomain/zero/1.0/',
     'name': 'semantic_layer',
     'prefixes': {'dcterms': {'prefix_prefix': 'dcterms',
                              'prefix_reference': 'http://purl.org/dc/terms/'},
                  'linkml': {'prefix_prefix': 'linkml',
                             'prefix_reference': 'https://w3id.org/linkml/'},
                  'rtl': {'prefix_prefix': 'rtl',
                          'prefix_reference': 'https://example.org/retail/ontology#'},
                  'skos': {'prefix_prefix': 'skos',
                           'prefix_reference': 'http://www.w3.org/2004/02/skos/core#'},
                  'sl': {'prefix_prefix': 'sl',
                         'prefix_reference': 'https://example.org/semantic-layer/'}},
     'source_file': 'schema\\semantic_layer.yaml',
     'title': 'Semantic layer metamodel'} )

class DialectType(str, Enum):
    postgresql = "postgresql"
    """
    PostgreSQL - the default dialect.
    """
    duckdb = "duckdb"
    """
    DuckDB in-process analytical database.
    """
    bigquery = "bigquery"
    """
    Google BigQuery.
    """
    snowflake = "snowflake"
    """
    Snowflake Data Cloud.
    """


class ColumnResolverType(str, Enum):
    linkml = "linkml"
    """
    Read columns from a LinkML YAML data schema (default).
    """
    db_introspect = "db_introspect"
    """
    Discover columns by querying PostgreSQL information_schema.
    """
    dbt = "dbt"
    """
    Read columns from a dbt schema.yml file.
    """


class Cardinality(str, Enum):
    MANY_TO_ONE = "MANY_TO_ONE"
    """
    Many rows here point to one row there. Safe to join (no fan-out).
    """
    ONE_TO_ONE = "ONE_TO_ONE"


class DimensionType(str, Enum):
    CATEGORICAL = "CATEGORICAL"
    TIME = "TIME"


class Aggregation(str, Enum):
    SUM = "SUM"
    COUNT = "COUNT"
    COUNT_DISTINCT = "COUNT_DISTINCT"
    AVG = "AVG"
    MIN = "MIN"
    MAX = "MAX"


class MetricType(str, Enum):
    SIMPLE = "SIMPLE"
    RATIO = "RATIO"


class MetricStatus(str, Enum):
    DRAFT = "DRAFT"
    """
    Still being discussed; hidden from normal queries.
    """
    PENDING_REVIEW = "PENDING_REVIEW"
    """
    Submitted by owner; awaiting data steward certification.
    """
    APPROVED = "APPROVED"
    """
    Certified by the owner; safe for dashboards and agents.
    """
    DEPRECATED = "DEPRECATED"
    """
    Kept for history; must not be used for new work.
    """



class SemanticLayer(ConfiguredBaseModel):
    """
    The whole semantic layer for one domain.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/semantic-layer', 'tree_root': True})

    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Entity', 'Dimension', 'Measure', 'Metric']} })
    description: Optional[str] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Dimension', 'Measure', 'Metric']} })
    data_schema: str = Field(default=..., description="""Path to the LinkML data schema whose classes are the physical tables.""", json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer']} })
    column_resolver: Optional[ColumnResolverType] = Field(default=ColumnResolverType("linkml"), description="""Which resolver to use for column discovery. Defaults to 'linkml'.""", json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer'], 'ifabsent': 'string(linkml)'} })
    dialect: Optional[DialectType] = Field(default=DialectType("postgresql"), description="""SQL dialect to generate. Defaults to 'postgresql'.""", json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer'], 'ifabsent': 'string(postgresql)'} })
    entities: list[Entity] = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer']} })
    dimensions: Optional[list[Dimension]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer']} })
    measures: Optional[list[Measure]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer']} })
    metrics: Optional[list[Metric]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer']} })


class Entity(ConfiguredBaseModel):
    """
    A business entity backed by one class (= one table) of the data schema.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sl:Entity', 'from_schema': 'https://example.org/semantic-layer'})

    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Entity', 'Dimension', 'Measure', 'Metric']} })
    linkml_class: str = Field(default=..., description="""Class name in the data schema; also the table name produced by gen-sqlddl.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Entity']} })
    ontology_class: Optional[str] = Field(default=None, description="""The ontology class this entity represents.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Entity'], 'slot_uri': 'sl:representsConcept'} })
    joins: Optional[list[Join]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['Entity']} })


class Join(ConfiguredBaseModel):
    """
    A declared, safe join from this entity to another one.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/semantic-layer'})

    to_entity: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Join']} })
    from_column: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Join']} })
    to_column: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Join']} })
    cardinality: Cardinality = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Join']} })


class Dimension(ConfiguredBaseModel):
    """
    Something you can group or filter by.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sl:Dimension',
         'from_schema': 'https://example.org/semantic-layer'})

    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Entity', 'Dimension', 'Measure', 'Metric']} })
    entity: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Measure']} })
    expression: str = Field(default=..., description="""SQL over the entity's columns (bare column names).""", json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Measure']} })
    type: DimensionType = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Metric']} })
    description: Optional[str] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Dimension', 'Measure', 'Metric']} })
    ontology_property: Optional[str] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension']} })
    aliases: Optional[list[str]] = Field(default=None, description="""Alternative names for this dimension (e.g. old names after a rename)""", json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Metric'], 'slot_uri': 'skos:altLabel'} })


class Measure(ConfiguredBaseModel):
    """
    An aggregation over one entity's rows. The entity fixes the grain.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sl:Measure', 'from_schema': 'https://example.org/semantic-layer'})

    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Entity', 'Dimension', 'Measure', 'Metric']} })
    entity: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Measure']} })
    aggregation: Aggregation = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Measure']} })
    expression: str = Field(default=..., description="""SQL over the entity's columns (bare column names).""", json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Measure']} })
    filters: Optional[list[Filter]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['Measure']} })
    description: Optional[str] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Dimension', 'Measure', 'Metric']} })


class Filter(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/semantic-layer'})

    dimension: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Filter']} })
    values: list[str] = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Filter']} })


class ChangeEntry(ConfiguredBaseModel):
    """
    One entry in a metric's version changelog.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/semantic-layer'})

    version: str = Field(default=..., description="""The version this entry describes (e.g. \"1.0.0\").""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry', 'Metric']} })
    date: str = Field(default=..., description="""ISO 8601 date when the change was made (e.g. \"2026-12-01\").""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
    author: str = Field(default=..., description="""Name or team who made the change.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
    change: str = Field(default=..., description="""Human-readable description of what changed and why.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })


class Metric(ConfiguredBaseModel):
    """
    A governed business metric that people and agents query by name.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'sl:Metric',
         'from_schema': 'https://example.org/semantic-layer',
         'rules': [{'description': 'A SIMPLE metric needs a measure.',
                    'postconditions': {'slot_conditions': {'measure': {'name': 'measure',
                                                                       'required': True}}},
                    'preconditions': {'slot_conditions': {'type': {'equals_string': 'SIMPLE',
                                                                   'name': 'type'}}}},
                   {'description': 'A RATIO metric needs a numerator and a '
                                   'denominator.',
                    'postconditions': {'slot_conditions': {'denominator': {'name': 'denominator',
                                                                           'required': True},
                                                           'numerator': {'name': 'numerator',
                                                                         'required': True}}},
                    'preconditions': {'slot_conditions': {'type': {'equals_string': 'RATIO',
                                                                   'name': 'type'}}}}]})

    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Entity', 'Dimension', 'Measure', 'Metric']} })
    label: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Metric'], 'slot_uri': 'skos:prefLabel'} })
    description: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['SemanticLayer', 'Dimension', 'Measure', 'Metric'],
         'slot_uri': 'skos:definition'} })
    type: MetricType = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Metric']} })
    measure: Optional[str] = Field(default=None, description="""Used when type is SIMPLE.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    numerator: Optional[str] = Field(default=None, description="""Used when type is RATIO.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    denominator: Optional[str] = Field(default=None, description="""Used when type is RATIO.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    status: MetricStatus = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    owner: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Metric'], 'slot_uri': 'dcterms:creator'} })
    concept: str = Field(default=..., description="""The ontology (glossary) concept this metric computes.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric'], 'slot_uri': 'sl:implementsConcept'} })
    synonyms: Optional[list[str]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['Metric'], 'slot_uri': 'skos:altLabel'} })
    aliases: Optional[list[str]] = Field(default=None, description="""Alternative API names that resolve to this metric (e.g. old names after a rename).""", json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension', 'Metric']} })
    unit: Optional[str] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    version: str = Field(default=..., description="""Semantic version of this metric definition (semver: MAJOR.MINOR.PATCH).""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry', 'Metric']} })
    changelog: Optional[list[ChangeEntry]] = Field(default=None, description="""Ordered history of changes to this metric definition.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })

    @field_validator('name')
    def pattern_name(cls, v):
        pattern=re.compile(r"^[a-z][a-z0-9_]*$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid name format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid name format: {v}"
            raise ValueError(err_msg)
        return v

    @field_validator('version')
    def pattern_version(cls, v):
        pattern=re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid version format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid version format: {v}"
            raise ValueError(err_msg)
        return v


# Model rebuild
# see https://pydantic-docs.helpmanual.io/usage/models/#rebuilding-a-model
SemanticLayer.model_rebuild()
Entity.model_rebuild()
Join.model_rebuild()
Dimension.model_rebuild()
Measure.model_rebuild()
Filter.model_rebuild()
ChangeEntry.model_rebuild()
Metric.model_rebuild()
