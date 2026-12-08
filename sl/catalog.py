"""Step 9: join the ontology (meaning) with the metric definitions (maths) in one RDF graph."""
import json

from rdflib import Graph, Literal, Namespace, RDF, URIRef
from rdflib.namespace import DCTERMS, SKOS
from linkml_runtime.utils.schemaview import SchemaView

from sl.compiler import SemanticLayerCompiler
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA

SL = Namespace("https://example.org/semantic-layer/")
sv = SchemaView(str(SL_SCHEMA))           # used to expand CURIEs like rtl:NetRevenue
expand = lambda curie: URIRef(sv.expand_curie(curie))

sl = SemanticLayerCompiler()               # loads + validates the definitions
g = Graph().parse(ONTOLOGY)
g.bind("sl", SL)
g.bind("rtl", Namespace("https://example.org/retail/ontology#"))

# 1. Turn every metric into RDF, linked to ontology terms
for m in sl.metrics.values():
    node = SL[f"metric/{m.name}"]
    g.add((node, RDF.type, SL.Metric))
    g.add((node, SL.name, Literal(m.name)))
    g.add((node, SKOS.prefLabel, Literal(m.label)))
    g.add((node, SKOS.definition, Literal(m.description)))
    g.add((node, SL.status, Literal(m.status)))
    g.add((node, DCTERMS.creator, Literal(m.owner)))
    g.add((node, SL.implementsConcept, expand(m.concept)))
    for s in m.synonyms or []:
        g.add((node, SKOS.altLabel, Literal(s)))
    for ref in filter(None, (m.measure, m.numerator, m.denominator)):
        entity = sl.entities[sl.measures[ref].entity]
        if entity.ontology_class:
            g.add((node, SL.computedOver, expand(entity.ontology_class)))

BUILD.mkdir(exist_ok=True)
g.serialize(BUILD / "semantic_catalog.ttl", format="turtle")
print(f"Wrote build/semantic_catalog.ttl ({len(g)} triples)\n")

PREFIXES = """
PREFIX sl:   <https://example.org/semantic-layer/>
PREFIX rtl:  <https://example.org/retail/ontology#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""

# 2. Which approved metric answers a word a person (or an LLM) used?
def find_metric(word: str):
    q = PREFIXES + """
    SELECT DISTINCT ?name ?status WHERE {
      ?m a sl:Metric ; sl:name ?name ; sl:status ?status ; sl:implementsConcept ?c .
      { ?m skos:altLabel ?l } UNION { ?m skos:prefLabel ?l }
      UNION { ?c skos:altLabel ?l } UNION { ?c skos:prefLabel ?l }
      FILTER (lcase(str(?l)) = lcase(?word))
    }"""
    return [(str(r.name), str(r.status)) for r in g.query(q, initBindings={"word": Literal(word)})]

for word in ["turnover", "basket size", "buyers", "churn"]:
    print(f"'{word}' ->", find_metric(word) or "no metric yet (a gap to discuss!)")

# 3. Governance check: glossary concepts that have no APPROVED metric yet
q_gaps = PREFIXES + """
SELECT ?label WHERE {
  ?c a skos:Concept ; skos:inScheme rtl:KpiScheme ; skos:prefLabel ?label .
  FILTER NOT EXISTS { ?m sl:implementsConcept ?c ; sl:status "APPROVED" }
}"""
print("\nGlossary concepts without an approved metric:", [str(r.label) for r in g.query(q_gaps)])

# 4. Inheritance through the ontology: metrics about any kind of Order
q_orders = PREFIXES + """
SELECT DISTINCT ?name ?aboutLabel WHERE {
  ?m sl:name ?name ; sl:implementsConcept ?c .
  ?c rtl:isAbout ?about . ?about rdfs:subClassOf* rtl:Order ; rdfs:label ?aboutLabel .
} ORDER BY ?name"""
print("\nMetrics about some kind of Order (uses rdfs:subClassOf*):")
for r in g.query(q_orders):
    print(f"  - {r.name}  (about: {r.aboutLabel})")

# 5. Export a compact context file an AI agent can be given
context = []
for m in sl.metrics.values():
    if m.status != "APPROVED":
        continue
    concept = expand(m.concept)
    refs = [r for r in (m.measure, m.numerator, m.denominator) if r]
    safe_dims = [  # only dimensions reachable without fan-out from every measure
        d for d, dim in sl.dimensions.items()
        if all(sl.join_path(sl.measures[r].entity, dim.entity) is not None for r in refs)
    ]
    context.append({
        "metric": m.name,
        "label": m.label,
        "definition": m.description,
        "business_meaning": str(g.value(concept, SKOS.definition)),
        "synonyms": sorted({*(m.synonyms or []), *map(str, g.objects(concept, SKOS.altLabel))}),
        "unit": m.unit,
        "owner": m.owner,
        "dimensions": safe_dims,
    })
(BUILD / "agent_context.json").write_text(json.dumps(context, indent=2))
print(f"\nWrote build/agent_context.json with {len(context)} approved metrics")