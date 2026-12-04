"""Service provisioning boundary.

The management platform never talks to network infrastructure directly; it asks a
Provisioner. The only implementation today is a simulator that issues placeholder
credentials and touches no real network resources. A real provisioner must only be
added for infrastructure the operator is authorised to run, and enabled via
PC_PROVISIONER=live.
"""

import secrets
from dataclasses import dataclass
from typing import Protocol


@dataclass
class ProvisionResult:
    external_ref: str
    credential: str


class ProvisionError(Exception):
    pass


class Provisioner(Protocol):
    name: str

    def provision(self, sub_no: str, node_code: str) -> ProvisionResult: ...
    def suspend(self, external_ref: str) -> None: ...
    def resume(self, external_ref: str) -> None: ...
    def terminate(self, external_ref: str) -> None: ...
    def rotate_credential(self, external_ref: str) -> str: ...


class MockProvisioner:
    name = "mock"
    fail_next = False  # test hook: simulate an upstream failure

    def _credential(self) -> str:
        return "SIMULATED-" + secrets.token_urlsafe(18)

    def provision(self, sub_no: str, node_code: str) -> ProvisionResult:
        if MockProvisioner.fail_next:
            MockProvisioner.fail_next = False
            raise ProvisionError("模拟开通失败（上游接口超时）")
        return ProvisionResult(external_ref=f"sim-{node_code}-{sub_no.lower()}", credential=self._credential())

    def suspend(self, external_ref: str) -> None:
        return None

    def resume(self, external_ref: str) -> None:
        return None

    def terminate(self, external_ref: str) -> None:
        return None

    def rotate_credential(self, external_ref: str) -> str:
        return self._credential()


provisioner: Provisioner = MockProvisioner()
