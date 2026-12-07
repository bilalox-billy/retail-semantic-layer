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
version = "None"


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


linkml_meta = LinkMLMeta({'default_prefix': 'retail',
     'description': 'A container class so a whole data file can be validated and '
                    'loaded in one go.',
     'id': 'https://example.org/retail/dataset',
     'imports': ['linkml:types', 'retail'],
     'name': 'retail_dataset',
     'prefixes': {'linkml': {'prefix_prefix': 'linkml',
                             'prefix_reference': 'https://w3id.org/linkml/'},
                  'retail': {'prefix_prefix': 'retail',
                             'prefix_reference': 'https://example.org/retail/schema/'}},
     'source_file': 'schema\\retail_dataset.yaml',
     'title': 'Retail dataset container'} )

class CustomerSegment(str, Enum):
    CONSUMER = "CONSUMER"
    SMALL_BUSINESS = "SMALL_BUSINESS"
    ENTERPRISE = "ENTERPRISE"


class ProductCategory(str, Enum):
    ELECTRONICS = "ELECTRONICS"
    HOME = "HOME"
    BOOKS = "BOOKS"
    SPORTS = "SPORTS"


class OrderStatus(str, Enum):
    PENDING = "PENDING"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    RETURNED = "RETURNED"



class Region(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'rtl:Region', 'from_schema': 'https://example.org/retail/schema'})

    region_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Region', 'Customer']} })
    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Region', 'Product'], 'slot_uri': 'schema:name'} })

    @field_validator('region_id')
    def pattern_region_id(cls, v):
        pattern=re.compile(r"^R[0-9]{2}$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid region_id format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid region_id format: {v}"
            raise ValueError(err_msg)
        return v


class Customer(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'rtl:Customer',
         'from_schema': 'https://example.org/retail/schema'})

    customer_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer', 'Order']} })
    full_name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer'], 'slot_uri': 'schema:name'} })
    email: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer'], 'slot_uri': 'schema:email'} })
    segment: CustomerSegment = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer']} })
    region_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Region', 'Customer'], 'slot_uri': 'rtl:locatedIn'} })
    signup_date: date = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer']} })

    @field_validator('customer_id')
    def pattern_customer_id(cls, v):
        pattern=re.compile(r"^C[0-9]{4}$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid customer_id format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid customer_id format: {v}"
            raise ValueError(err_msg)
        return v

    @field_validator('email')
    def pattern_email(cls, v):
        pattern=re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid email format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid email format: {v}"
            raise ValueError(err_msg)
        return v


class Product(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'rtl:Product', 'from_schema': 'https://example.org/retail/schema'})

    product_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Product', 'OrderItem']} })
    name: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Region', 'Product'], 'slot_uri': 'schema:name'} })
    category: ProductCategory = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Product']} })
    list_price: Decimal = Field(default=..., ge=0, json_schema_extra = { "linkml_meta": {'domain_of': ['Product']} })

    @field_validator('product_id')
    def pattern_product_id(cls, v):
        pattern=re.compile(r"^P[0-9]{3}$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid product_id format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid product_id format: {v}"
            raise ValueError(err_msg)
        return v


class Order(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'rtl:Order', 'from_schema': 'https://example.org/retail/schema'})

    order_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Order', 'OrderItem']} })
    customer_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Customer', 'Order'], 'slot_uri': 'rtl:placedBy'} })
    order_date: date = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Order']} })
    status: OrderStatus = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Order']} })
    shipping_fee: Optional[Decimal] = Field(default=None, ge=0, json_schema_extra = { "linkml_meta": {'domain_of': ['Order']} })

    @field_validator('order_id')
    def pattern_order_id(cls, v):
        pattern=re.compile(r"^O[0-9]{5}$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid order_id format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid order_id format: {v}"
            raise ValueError(err_msg)
        return v


class OrderItem(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'class_uri': 'rtl:OrderItem',
         'from_schema': 'https://example.org/retail/schema'})

    order_item_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['OrderItem']} })
    order_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Order', 'OrderItem'], 'slot_uri': 'rtl:partOfOrder'} })
    product_id: str = Field(default=..., json_schema_extra = { "linkml_meta": {'domain_of': ['Product', 'OrderItem'], 'slot_uri': 'rtl:refersToProduct'} })
    quantity: int = Field(default=..., ge=1, json_schema_extra = { "linkml_meta": {'domain_of': ['OrderItem']} })
    unit_price: Decimal = Field(default=..., ge=0, json_schema_extra = { "linkml_meta": {'domain_of': ['OrderItem']} })
    discount: Optional[Decimal] = Field(default=0, ge=0, json_schema_extra = { "linkml_meta": {'domain_of': ['OrderItem'], 'ifabsent': 'float(0)'} })
    line_total: Optional[Decimal] = Field(default=None, description="""Derived row-level value. The loader computes it from equals_expression.""", json_schema_extra = { "linkml_meta": {'domain_of': ['OrderItem'],
         'equals_expression': '{quantity} * {unit_price} - {discount}'} })

    @field_validator('order_item_id')
    def pattern_order_item_id(cls, v):
        pattern=re.compile(r"^OI[0-9]{6}$")
        if isinstance(v, list):
            for element in v:
                if isinstance(element, str) and not pattern.search(element):
                    err_msg = f"Invalid order_item_id format: {element}"
                    raise ValueError(err_msg)
        elif isinstance(v, str) and not pattern.search(v):
            err_msg = f"Invalid order_item_id format: {v}"
            raise ValueError(err_msg)
        return v


class RetailDataset(ConfiguredBaseModel):
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/retail/dataset', 'tree_root': True})

    regions: Optional[list[Region]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['RetailDataset']} })
    customers: Optional[list[Customer]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['RetailDataset']} })
    products: Optional[list[Product]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['RetailDataset']} })
    orders: Optional[list[Order]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['RetailDataset']} })
    order_items: Optional[list[OrderItem]] = Field(default=None, json_schema_extra = { "linkml_meta": {'domain_of': ['RetailDataset']} })


# Model rebuild
# see https://pydantic-docs.helpmanual.io/usage/models/#rebuilding-a-model
Region.model_rebuild()
Customer.model_rebuild()
Product.model_rebuild()
Order.model_rebuild()
OrderItem.model_rebuild()
RetailDataset.model_rebuild()
