import axios from 'axios';
import { API_BASE_URL } from './apiBaseUrl';

const versionClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

export default versionClient;
