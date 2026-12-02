from datetime import date

import pandas as pd

from bankml.features.credit.anchor import compute_application_dates


def test_application_dates_are_the_same_for_a_date_or_a_quoted_string():
    # configs/credit.yaml quotes its dates for DVC params (ADR-0028); YAML used to read them as
    # dates. pandas gives the two different resolutions, which changed the features by fractions
    # of a second until the anchor was pinned to whole seconds.
    applications = pd.DataFrame({"SK_ID_CURR": range(100_000, 100_007)})

    from_dates = compute_application_dates(applications, date(2016, 1, 1), date(2018, 6, 30))
    from_strings = compute_application_dates(applications, "2016-01-01", "2018-06-30")

    pd.testing.assert_series_equal(from_dates, from_strings)
    assert (from_strings == from_strings.dt.floor("s")).all()
