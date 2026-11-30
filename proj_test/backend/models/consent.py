from typing import Literal
from pydantic import BaseModel, StrictBool

class Consent(BaseModel):
    provider: Literal["storage", "google"]
    accepted: StrictBool

