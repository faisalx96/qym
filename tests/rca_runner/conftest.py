"""The RCA runner lives outside the packages (runners/rca); put it on the import path."""

import os
import sys

RUNNER_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "runners", "rca"))
if RUNNER_DIR not in sys.path:
    sys.path.insert(0, RUNNER_DIR)
