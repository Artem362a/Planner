import { useEffect, useState } from "react";
import { fetchCategories } from "../../../api/tasks";

function categoriesArrayToMap(items) {
  const result = {};
  for (const item of items) {
    result[item.key] = {
      id: item.id,
      title: item.title,
      color: item.color,
      icon: item.icon || "tag",
    };
  }
  return result;
}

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
