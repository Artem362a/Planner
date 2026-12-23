import { useEffect, useState } from "react";
import { fetchCategories } from "../../../api/tasks";
import { categoriesArrayToMap } from "../../../utils/categories";

export function useCategories() {
  const [categories, setCategories] = useState({});

  const reloadCategories = () =>
    fetchCategories()
      .then((items) => setCategories(categoriesArrayToMap(items)))
      .catch(console.error);

  useEffect(() => {
    reloadCategories();
  }, []);

  return { categories, reloadCategories };
}
