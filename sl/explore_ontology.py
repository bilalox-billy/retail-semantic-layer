from rdflib import Graph
from sl.config import ONTOLOGY

g = Graph().parse(ONTOLOGY, format="turtle")
print(f"Loaded {len(g)} triples from {ONTOLOGY.name}\n")



print("Entity types and their parents:")
q_classes = """
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?label ?parentLabel WHERE {
  ?c a owl:Class ; rdfs:label ?label .
  OPTIONAL { ?c rdfs:subClassOf ?p . ?p rdfs:label ?parentLabel }
} ORDER BY ?label
"""
for row in g.query(q_classes):
    parent = f"  (is a {row.parentLabel})" if row.parentLabel else ""
    print(f"  - {row.label}{parent}")

print("\nRelationships (domain -> property -> range):")
q_props = """
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?d ?label ?r WHERE {
  ?p a owl:ObjectProperty ; rdfs:label ?label ;
     rdfs:domain/rdfs:label ?d ; rdfs:range/rdfs:label ?r .
} ORDER BY ?d
"""
for row in g.query(q_props):
    print(f"  - {row.d} --{row.label}--> {row.r}")


print("\nKPI glossary (meaning only - notice there is no formula):")
q_kpi = """
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rtl:  <https://example.org/retail/ontology#>
SELECT ?label ?definition (GROUP_CONCAT(?alt; separator=", ") AS ?synonyms) WHERE {
  ?k a skos:Concept ; skos:prefLabel ?label ; skos:definition ?definition .
  OPTIONAL { ?k skos:altLabel ?alt }
} GROUP BY ?label ?definition ORDER BY ?label
"""
for row in g.query(q_kpi):
    syn = f"  [synonyms: {row.synonyms}]" if row.synonyms else ""
    print(f"  - {row.label}: {row.definition}{syn}")



