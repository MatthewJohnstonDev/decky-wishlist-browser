"""Collect the backend suites for both unittest discovery and direct invocation."""
import unittest

from tests.backend.accounts import AccountDataTest
from tests.backend.cache import CacheTest
from tests.backend.discovery import DiscoveryTest
from tests.backend.game_details import GameDetailsTest
from tests.backend.heroic import HeroicTest
from tests.backend.hltb import HltbTest
from tests.backend.http_pool import HttpPoolTest
from tests.backend.itad import ItadTest
from tests.backend.parsing import PureHelpersTest
from tests.backend.service_health import ServiceHealthTest
from tests.backend.steam import SteamTest
from tests.backend.waitlist import WaitlistTest


if __name__ == "__main__":
    unittest.main()
