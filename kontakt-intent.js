"use strict";
(() => {
  const values = new Map([
    ["wlz", "Modernizacja WLZ i instalacji budynków wielorodzinnych"],
    ["firmy", "Instalacje elektryczne dla firm i deweloperów"]
  ]);
  const value = values.get(new URLSearchParams(location.search).get("usluga"));
  const select = document.querySelector('#zapytanie select[name="Usługa"]');
  if (value && select && Array.from(select.options).some(option => option.value === value)) select.value = value;
})();
