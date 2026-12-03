from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from typing import Optional, List, Any, Dict
from datetime import datetime
from typing_extensions import Annotated

# Use Annotated String constraints for descriptions
NonEmptyStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]

class QualityEventBase(BaseModel):
    title: str = Field(..., max_length=255)
    description: Optional[str] = None
    customer_impact: Optional[str] = None
    financial_impact: Optional[str] = None
    compliance_impact: Optional[str] = None
    expected_outcome: Optional[str] = None
    actual_outcome: Optional[str] = None
    severity: str = Field(..., max_length=50)
    process_id: Optional[str] = None
    sub_process_id: Optional[str] = None
    error_type_id: Optional[str] = None
    sop_id: Optional[str] = None
    team_id: Optional[str] = None
    owner_id: Optional[str] = None
    employee_id: Optional[str] = None

class QualityEventCreate(QualityEventBase):
    status: Optional[str] = None

class QualityEventUpdate(BaseModel):
    expected_version: Optional[int] = None
    title: Optional[str] = Field(None, max_length=255)
    description: Optional[str] = None
    customer_impact: Optional[str] = None
    financial_impact: Optional[str] = None
    compliance_impact: Optional[str] = None
    expected_outcome: Optional[str] = None
    actual_outcome: Optional[str] = None
    severity: Optional[str] = Field(None, max_length=50)
    process_id: Optional[str] = None
    sub_process_id: Optional[str] = None
    error_type_id: Optional[str] = None
    sop_id: Optional[str] = None
    team_id: Optional[str] = None
    owner_id: Optional[str] = None
    employee_id: Optional[str] = None
    # Protected fields are NOT included in update schema

class QualityEventResponse(QualityEventBase):
    model_config = ConfigDict(from_attributes=True)
    
    id: str
    event_number: Optional[str] = None
    tenant_id: str
    project_id: str
    status: str
    version: int
    created_by_id: str
    created_at: datetime
    updated_at: datetime
    sla_due_at: Optional[datetime] = None
    sla_status: Optional[str] = None
    employee_name: Optional[str] = None
    team_name: Optional[str] = None
    owner_name: Optional[str] = None
    created_by_name: Optional[str] = None
    root_cause: Optional[str] = None
    evidence: List[Dict[str, Any]] = Field(default_factory=list)
    rebuttal: Optional[Dict[str, Any]] = None
    rca: Optional[Dict[str, Any]] = None
    corrective_actions: List[Dict[str, Any]] = Field(default_factory=list)
    effectiveness: Optional[Dict[str, Any]] = None
    history: List[Dict[str, Any]] = Field(default_factory=list)

class QualityEventList(BaseModel):
    items: List[QualityEventResponse]
    total: int
    page: int
    size: int
    next_cursor: Optional[datetime] = None

class QualityEventTransition(BaseModel):
    target_state: str
    expected_version: int
    reason: Optional[str] = None


class NLSearchRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=500)
    limit: int = Field(50, ge=1, le=100)


class NLSearchItemResponse(QualityEventResponse):
    relevance_score: Optional[int] = None
    matched_terms: List[str] = Field(default_factory=list)


class NLSearchResponse(BaseModel):
    query: str
    interpreted_filters: Dict[str, Any]
    interpretation_summary: str
    used_ai: bool
    total_matches: int
    items: List[NLSearchItemResponse]
